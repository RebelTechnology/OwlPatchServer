#!/bin/sh
# Browser check of the Play tab's parameters on the built SPA against the fixture mock: with sound on,
# dragging the Gain knob and pressing the Pushbutton with the mouse reach the running patch (the AudioWorklet), which
# is read back as its parameter value, its button state and its output level, and the page logs no NaN or undefined.
# Opens the audio input drop-down from the mini player title and leaves a screenshot of it.
#
#   test/smoke-play-params.sh      (builds spa/dist if missing; screenshots in test/out/play-params)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/play-params"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${OPL_SESSION:-local}-params"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=30000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

ab() { agent-browser --session "$SESSION" "$@"; }

status=0
step=""
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

# The centre of an element as "x y".
centre() {
  ab eval "(r => Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2))(document.querySelector('$1').getBoundingClientRect())" 2>&1 | tr -d '"'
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

ab set viewport 1280 1100 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "about:blank" >/dev/null 2>&1
ab open "$BASE/patch/Synthetic_Gain#Play" >/dev/null 2>&1 || { echo "could not open the patch"; exit 1; }

step="sound on"
wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "an enabled SOUND button"
ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the patch to process audio"
ab eval "window.__meterSeen = null; window.__owlPatchAudio.onMeter(m => { window.__meterSeen = m; }); 1" >/dev/null 2>&1
wait_for "window.__meterSeen && window.__meterSeen.peak" "meter data from the patch"
# Level before any parameter is touched, read by the same meter as after.
before=$(ab eval "window.__meterSeen.peak.out[0]" 2>&1)
startgain=$(ab eval "window.__owlPatchAudio.getParameter(0)" 2>&1)

step="knob"
set -- $(centre '[class*="float-parameter"]')
[ $# -eq 2 ] || { fail "no knob on the Play tab"; exit 1; }
ab mouse move "$1" "$2" >/dev/null 2>&1
ab mouse down >/dev/null 2>&1
y=$2
for _ in 1 2 3 4 5 6 7 8 9; do
  y=$((y - 10))
  ab mouse move "$1" "$y" >/dev/null 2>&1
  sleep 0.1
done
ab mouse up >/dev/null 2>&1
wait_for "(v => typeof v === 'number' && isFinite(v) && v > 0.8 && v <= 1 && v !== $startgain)(window.__owlPatchAudio.getParameter(0))" "the Gain parameter of the running patch to take the knob's value"
wait_for "window.__meterSeen.peak.out[0] !== $before" "the output level to change with the Gain knob"
ab screenshot "$OUT/play-knob-moved.png" >/dev/null 2>&1
check_errors

step="button"
set -- $(centre '[class*="boolparam-push-button"]')
[ $# -eq 2 ] || { fail "no button on the Play tab"; exit 1; }
ab mouse move "$1" "$2" >/dev/null 2>&1
ab mouse down >/dev/null 2>&1
wait_for "(window.__owlPatchAudio.getButtons() & 16) !== 0" "the patch to see the button pressed"
ab mouse up >/dev/null 2>&1
wait_for "(window.__owlPatchAudio.getButtons() & 16) === 0" "the patch to see the button released"
check_errors

step="no NaN or undefined sent to the patch"
logs=$(ab console 2>&1)
printf '%s' "$logs" | grep -q 'sending data to patch' || fail "the page never logged a value sent to the patch"
printf '%s' "$logs" | grep 'sending data to patch' | grep -Eq 'value: (NaN|undefined)' && fail "a NaN or undefined value was sent to the patch"

step="audio input selector"
[ "$(ab eval "document.querySelectorAll('.play-meter-row select, .mini-player select, .target-device select').length" 2>&1)" = 0 ] || fail "a native select on the Play tab"
ab click '.mini-player-title' >/dev/null 2>&1 || fail "no mini player title"
wait_for "!document.querySelector('.mini-player-menu').hidden && document.querySelectorAll('.mini-player-menu .selector-option').length >= 3" "the audio input menu to open"
ab screenshot "$OUT/play-input-dropdown.png" >/dev/null 2>&1
ab click '.mini-player-menu .selector-option[data-value="synth-lead"]' >/dev/null 2>&1 || fail "could not choose Synth Lead"
wait_for "document.querySelector('.mini-player-track').dataset.value === 'synth-lead' && document.querySelector('.mini-player-menu').hidden" "Synth Lead to be chosen"
# the keyboard: ArrowDown on the title opens the menu on the current choice, ArrowDown and Enter choose the next, Escape closes
ab focus '.mini-player-title' >/dev/null 2>&1 || fail "could not focus the mini player title"
ab press ArrowDown >/dev/null 2>&1
wait_for "document.activeElement && document.activeElement.dataset.value === 'synth-lead'" "the menu to open on Synth Lead"
ab press ArrowDown >/dev/null 2>&1
ab press Enter >/dev/null 2>&1
wait_for "document.querySelector('.mini-player-track').dataset.value === 'synth-bass' && document.activeElement === document.querySelector('.mini-player-title')" "Synth Bass chosen with the keyboard"
ab press ArrowDown >/dev/null 2>&1
ab press Escape >/dev/null 2>&1
wait_for "document.querySelector('.mini-player-menu').hidden && document.querySelector('.mini-player-track').dataset.value === 'synth-bass'" "Escape to close the menu"
# a second click on the title closes the menu
ab click '.mini-player-title' >/dev/null 2>&1
wait_for "!document.querySelector('.mini-player-menu').hidden" "the audio input menu to open again"
ab click '.mini-player-title' >/dev/null 2>&1
wait_for "document.querySelector('.mini-player-menu').hidden" "a second click on the title to close the menu"
check_errors

[ $status -eq 0 ] && echo "play-params smoke ok"
exit $status
