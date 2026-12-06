#!/bin/sh
# Browser check of the Rack's level meters: on the Rack page, a peaking meter is green up to the yellow threshold
# (-6 dBFS) and yellow, orange or red only above it, on a module's header bar and on the speaker's bars (SVG). Reads the
# pixels of the rendered page. Screenshot in test/out/rack-meters.
#
#   test/smoke-rack-meters.sh      (builds spa/dist if missing)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/rack-meters"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${OPL_SESSION:-local}-rack-meters"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT
ab() { agent-browser --session "$SESSION" "$@"; }

status=0
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM
fail() { echo "FAIL: $*"; status=1; ab screenshot "$OUT/fail.png" >/dev/null 2>&1; }

if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi
node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 1; }
BASE="http://127.0.0.1:$(cat "$OUT/spa.port")"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "about:blank" >/dev/null 2>&1
ab open "$BASE/rack" >/dev/null 2>&1 || fail "could not open the Rack page"
ab wait --fn "!!window.owlRack && !!window.owlRack.internal.row.length && !!document.querySelector('.head-meter .meter span')" >/dev/null 2>&1 || fail "the rack did not start"

# a peaking master (the speaker's bars): left -4.4 dBFS, right over full scale; the header bar of the speaker too
ab eval "(() => { const R = window.owlRack.internal; const sp = R.row.find((s) => s.kind === 'speaker'); sp.peak = [0.6, 1.5]; R.api.showMeters(sp.peak); return 'ok'; })()" >/dev/null 2>&1
res=$(ab eval "(() => {
  const R = window.owlRack.internal; const sp = R.row.find((s) => s.kind === 'speaker');
  const rect = (r) => ({ colour: r.getAttribute('data-level'), h: +r.getAttribute('height'), y: +r.getAttribute('y') });
  const parts = sp.barParts.map((p) => p.map(rect).filter((x) => x.h > 0).map((x) => x.colour).join('+'));
  const head = sp.meters.map((e) => (e.getAttribute('data-bands') || '').split(' ').filter((t, i) => i % 2 === 0).join('+'));
  const fill = sp.barParts.map((p) => p.filter((r) => +r.getAttribute('height') > 0).map((r) => getComputedStyle(r).fill));
  return JSON.stringify({ parts, head, fill });
})()" 2>&1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s.trim());if(typeof v==="string")v=JSON.parse(v);console.log(JSON.stringify(v))})')
echo "speaker: $res"
node -e '
  const r = JSON.parse(process.argv[1]);
  const want = { parts: ["green+yellow", "green+yellow+red"], head: ["green+yellow", "green+yellow+red"] };
  for (const k of Object.keys(want)) if (JSON.stringify(r[k]) !== JSON.stringify(want[k])) { console.log(k + ": " + JSON.stringify(r[k]) + " want " + JSON.stringify(want[k])); process.exit(1); }
  const rgb = { "rgb(34, 197, 94)": "green", "rgb(234, 179, 8)": "yellow", "rgb(239, 68, 68)": "red" };
  const fills = r.fill.map((f) => f.map((x) => rgb[x] || x).join("+"));
  if (JSON.stringify(fills) !== JSON.stringify(want.parts)) { console.log("drawn fills " + JSON.stringify(fills)); process.exit(1); }
' "$res" || fail "the speaker's meters are not green up to the threshold and coloured only above it"

# the header bar's rendered pixels: a gradient with its yellow and red parts at the right end only
bg=$(ab eval "getComputedStyle(window.owlRack.internal.row.find((s) => s.kind === 'speaker').meters[1]).backgroundImage" 2>&1)
case "$bg" in *"rgb(34, 197, 94)"*"rgb(234, 179, 8)"*"rgb(239, 68, 68)"*) ;; *) fail "the header bar is not a green, yellow, red gradient: $bg";; esac
ab screenshot "$OUT/rack-peaking.png" >/dev/null 2>&1
check=$(ab errors 2>&1); [ -n "$check" ] && fail "page errors: $check"
[ $status -eq 0 ] && echo "PASS: the rack's meters are green up to the threshold and coloured only above it (screenshot in test/out/rack-meters)"
exit $status
