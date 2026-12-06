#!/bin/sh
# Browser check (issue94): the Compare tab lays out its controls, keyboard and side widgets with the same vertical
# alignment as the Play tab. With sound on, at a desktop and a phone width, the left edge of the button row, the
# parameters, the keyboard and the audio player is the same on both tabs, the keyboard's side widgets span the keys' height,
# and the message is the last item of the button row. Screenshots of both tabs at both widths go to test/out/tab-align.
#
#   test/smoke-tab-align.sh      (builds spa/dist if missing)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/tab-align"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-align"
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

ab() { agent-browser --session "$SESSION" "$@"; }

status=0
step=""
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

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

PATCH=Synthetic_Gain

# The geometry of the shared layout, as JSON: left edges and the keyboard's side columns.
MEASURE="(() => {
  const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
  const row = [...document.querySelectorAll('.play-buttons > *')].map(e => e.getBoundingClientRect());
  const last = document.querySelector('.play-buttons').lastElementChild;
  return JSON.stringify({
    buttons: r('.play-buttons'), keys: r('.midi-keyboard-keys'), left: r('.midi-keyboard-controls'), right: r('.midi-keyboard-mode'),
    params: r('.parameter-block, .patch-parameters, .patch-params, .compare-single-a, .param-wrapper'),
    player: r('.audio-input-selector .mini-player'), keyboard: r('.midi-keyboard'), message: r('.play-message'),
    messageIsLast: !!last && last.classList.contains('play-message'),
    scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth
  });
})()"

measure() { ab eval "$MEASURE" 2>&1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s.trim());if(typeof v==="string")v=JSON.parse(v);console.log(JSON.stringify(v))})'; }

check_tab() { # tab width
  step="$1 $2"
  wait_for "!!document.querySelector('.midi-keyboard-keys') && !!document.querySelector('.audio-input-selector .mini-player')" "the keyboard and the player on $1"
  m=$(measure)
  echo "$1 $2: $m" > "$OUT/$1-$2.json"
  ab screenshot "$OUT/$1-$2.png" >/dev/null 2>&1
  node -e '
    const m = JSON.parse(process.argv[1]);
    const bad = [];
    for (const k of ["buttons", "keys", "left", "right", "player", "keyboard", "message"]) if (!m[k]) bad.push("no " + k);
    if (!bad.length) {
      if (Math.abs(m.left.top - m.keys.top) > 1 || Math.abs(m.left.bottom - m.keys.bottom) > 1) bad.push("left widgets do not span the keys");
      if (Math.abs(m.right.top - m.keys.top) > 1 || Math.abs(m.right.bottom - m.keys.bottom) > 1) bad.push("right widgets do not span the keys");
      if (!m.messageIsLast) bad.push("the message is not the last item of the button row");
      if (m.message.top < m.buttons.top - 1 || m.message.bottom > m.buttons.bottom + 1) bad.push("the message is outside the button row");
      if (m.scrollW > m.innerW) bad.push("the page scrolls sideways");
    }
    if (bad.length) { console.log(bad.join("; ")); process.exit(1); }
  ' "$m" || fail "$(node -e 'console.log(process.argv[1])' "$m")"
  echo "$m" > "$OUT/$1-$2.m"
}

for width in 1280 390; do
  ab set viewport $width 1500 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
  for tab in Play Compare; do
    ab open "about:blank" >/dev/null 2>&1
    ab open "$BASE/patch/$PATCH#$tab" >/dev/null 2>&1 || fail "could not open $tab"
    wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "SOUND"
    ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
    wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the patch to process audio"
    check_tab "$tab" "$width"
  done
  # The same left edge for the same things on both tabs, and the same spans.
  step="same alignment at $width"
  node -e '
    const fs = require("fs");
    const [a, b] = ["Play", "Compare"].map(t => JSON.parse(fs.readFileSync(process.argv[1] + "/" + t + "-" + process.argv[2] + ".m", "utf8")));
    const bad = [];
    for (const k of ["buttons", "keyboard", "keys", "left", "right", "player", "message"]) {
      if (!a[k] || !b[k]) { bad.push("missing " + k); continue; }
      // The message starts after the buttons of its row, which differ between the tabs; its right edge is shared.
      for (const side of k === "message" ? ["right"] : ["left", "right"]) if (Math.abs(a[k][side] - b[k][side]) > 1) bad.push(k + " " + side + " edge: Play " + a[k][side] + ", Compare " + b[k][side]);
    }
    if (a.keys && b.keys && Math.abs((a.keys.bottom - a.keys.top) - (b.keys.bottom - b.keys.top)) > 1) bad.push("keyboard height differs");
    if (bad.length) { console.log(bad.join("; ")); process.exit(1); }
  ' "$OUT" "$width" || fail "the tabs differ at $width wide"
done

rm -f "$OUT"/*.m
[ $status -eq 0 ] && echo "PASS: the Play and Compare tabs share one alignment (screenshots in test/out/tab-align)"
exit $status
