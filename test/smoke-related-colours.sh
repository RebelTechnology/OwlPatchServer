#!/bin/sh
# Browser check of the More like this row (issue91) against the fixture mock (test/spa-server.js): on the About tab of
# a patch with related patches, the text of each related patch (its link, author and tags) must not have the colour of
# what it sits on (its own background, or the nearest ancestor's that is not transparent, else the white page), and must
# keep a readable contrast (at least 4.5:1). Saves a screenshot of the About tab.
#
#   test/smoke-related-colours.sh      (builds spa/dist if missing; screenshot in test/out/related-colours)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/related-colours"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${LOOP_SESSION:-${OPL_SESSION:-local}}-related-colours"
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

fail() { echo "FAIL: $*"; status=1; }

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
echo "SPA on $BASE"

ab set viewport 1280 1100 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "$BASE/patch/Fork_Source#About" >/dev/null 2>&1 || fail "could not open the patch"
ab wait --fn "!!document.querySelector('#related-patches .related-patch')" >/dev/null 2>&1 || fail "no related patches on the About tab"

# One line per related patch element: "<selector> <colour> <background> <ratio>"; the background is the nearest
# ancestor's that is not transparent, else white.
JS="(() => {
  const parse = c => { const m = c.match(/[0-9.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const backdrop = el => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return getComputedStyle(e).backgroundColor; } return 'rgb(255, 255, 255)'; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const out = [];
  document.querySelectorAll('#related-patches .related-patch a, #related-patches .related-patch-author, #related-patches .related-patch-tags').forEach(el => {
    const fg = getComputedStyle(el).color, bg = backdrop(el);
    const a = lum(parse(fg)), b = lum(parse(bg));
    out.push(el.className + '|' + fg + '|' + bg + '|' + ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2));
  });
  return out.join(';');
})()"
rows=$(ab eval "$JS" 2>&1 | tr -d '"')
[ -n "$rows" ] || fail "no related patch text found"
echo "$rows" | tr ';' '\n' | while IFS='|' read -r cls fg bg ratio; do
  [ -n "$cls" ] || continue
  echo "  ${cls:-link}: colour $fg on $bg, contrast $ratio"
done > "$OUT/colours.txt"
cat "$OUT/colours.txt"
for row in $(echo "$rows" | tr ' ' '_' | tr ';' ' '); do
  fg=$(echo "$row" | cut -d'|' -f2); bg=$(echo "$row" | cut -d'|' -f3); ratio=$(echo "$row" | cut -d'|' -f4)
  [ "$fg" = "$bg" ] && fail "related patch text colour equals its background ($fg)"
  [ "$(python3 -c "print(1 if float('$ratio') >= 4.5 else 0)")" = 1 ] || fail "related patch text contrast $ratio is below 4.5 ($fg on $bg)"
done
errs=$(ab errors 2>&1)
[ -n "$errs" ] && fail "page errors: $errs"

ab eval "document.querySelector('#related-patches').scrollIntoView({ block: 'center' })" >/dev/null 2>&1
ab screenshot "$OUT/about-related.png" >/dev/null 2>&1
[ -s "$OUT/about-related.png" ] || fail "no screenshot"

if [ $status -eq 0 ]; then echo "related colours ok (screenshot $OUT/about-related.png)"; else echo "related colours FAILED (screenshot $OUT/about-related.png)"; fi
exit $status
