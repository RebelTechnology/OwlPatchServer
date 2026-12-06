#!/bin/sh
# Browser smoke of the A/B compare against the fixture mock (test/spa-server.js): on a patch's Compare tab, pick a
# second patch with the sound off (it starts with the sound), switch A/B by the titles and their A and B buttons
# (output routing follows, both patches keep running), the meters and the Play tab's bottom row, open a link
# with a compare (sound off until enabled, then the compare starts on the shared side), go to the Play tab with the sound
# still on, and a patch with no web build fails clearly.
#
#   test/smoke-compare.sh      (builds spa/dist if missing; screenshots in test/out/compare)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/compare"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-compare"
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

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}

expect_text() {
  got=$(ab get text "$1" 2>&1) || { fail "no element $1"; return; }
  printf '%s' "$got" | grep -qiF -- "$2" || fail "$1 does not show '$2' (shows: $(printf '%s' "$got" | head -c 300))"
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "$BASE/$1" >/dev/null 2>&1 || fail "could not open $1"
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

enable_sound() {
  wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "an enabled SOUND button"
  ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
  wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the patch to process audio"
}

gains() { ab eval "JSON.stringify(window.__owlCompare.gains())" 2>&1; }

PATCH=Synthetic_Gain
OTHER=Synthetic_Pd_Delay

ab set viewport 1280 1300 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "$BASE/" >/dev/null 2>&1

pressed() { ab eval "[...document.querySelectorAll('.compare-pick')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent).join()" 2>&1; }

# --- pick the second patch with the sound off ------------------------------------------------
step="pick with sound off"
visit "patch/$PATCH#Compare"
wait_for "!!document.querySelector('.play-buttons')" "the Compare tab"
wait_for "!!document.querySelector('.compare-side-b .compare-search')" "the compare picker with the sound off"
ab fill '.compare-side-b .compare-search' 'pd del' >/dev/null 2>&1 || fail "no search field"
wait_for "document.querySelectorAll('.compare-result').length === 1" "one match for 'pd del'"
expect_text '.compare-results' "Synthetic Pd Delay"
ab screenshot "$OUT/play-compare-picker.png" >/dev/null 2>&1
ab click ".compare-result[data-seo-name=$OTHER]" >/dev/null 2>&1 || fail "no result to pick"
expect_text '.compare-side-b .compare-side-name' "Synthetic Pd Delay"
expect_text '.compare-pending' "Turn SOUND on"
[ "$(ab eval "String(!!window.__owlCompare)" 2>&1)" = '"false"' ] || fail "the second patch runs with the sound off"
for sel in '.compare-bar' '.compare-switch' '.compare-leave'; do
  [ "$(ab eval "String(!!document.querySelector('$sel'))" 2>&1)" = '"false"' ] || fail "the Compare tab still has $sel"
done
ab eval "String(document.querySelector('.compare').textContent.includes('RECORD'))" 2>&1 | grep -q false || fail "the RECORD note is still there"
# side B shows its controls with the sound off, as A does
wait_for "document.querySelectorAll('.compare-side-b svg').length > 0" "side B's controls with the sound off"
[ "$(ab eval "document.querySelectorAll('.compare-side-a svg').length > 0" 2>&1)" = 'true' ] || fail "side A shows no controls with the sound off"
ab screenshot "$OUT/compare-sound-off.png" >/dev/null 2>&1
wait_for "!!document.querySelector('.play-meter-row .play-displays canvas')" "the meter on the Compare tab with the sound off"
check_errors

# --- the sound starts both patches -------------------------------------------------------------------------
step="pick"
enable_sound
wait_for "!!document.querySelector('.compare-active')" "the compare to start"
wait_for "window.__owlCompare && window.__owlCompare.b.stats.blocks > 3" "the second patch to process audio"
expect_text '.compare-side-a .compare-side-name' "Synthetic Gain"
expect_text '.compare-side-b .compare-side-name' "Synthetic Pd Delay"
[ "$(pressed)" = '"A"' ] || fail "A is not the selected side: $(pressed)"
expect_text '.compare-output' "Output: A"
[ "$(gains)" = '"{\"A\":1,\"B\":0}"' ] || fail "unexpected gains after starting: $(gains)"
[ "$(ab eval "document.querySelectorAll('.compare-side-a .param-wrapper, .compare-side-a input, .compare-side-a [class*=arameter]').length > 0" 2>&1)" = 'true' ] || fail "side A shows no parameter controls"
[ "$(ab eval "document.querySelectorAll('.compare-side-b input[type=range]').length" 2>&1)" = '0' ] || fail "side B shows sliders"
[ "$(ab eval "document.querySelectorAll('.compare-side-b svg').length > 0" 2>&1)" = 'true' ] || fail "side B shows no knobs"
wait_for "!!document.querySelector('.play-meter-row .play-displays canvas')" "the meter on the Compare tab"
# a peaking bar is green up to the threshold, and yellow or red only above it
ab eval "$(cat test/meter-probe.js)" >/dev/null 2>&1
ab eval "window.__meterProbe.peak()" >/dev/null 2>&1
ab eval "window.__meterProbe.show()" >/dev/null 2>&1
sleep 1
c=$(ab eval "window.__meterProbe.colours([0.3, 0.8, 0.93, 0.975]).join()" 2>&1 | tr -d '"')
[ "$c" = "green,green,yellow,red" ] || fail "a peaking bar is not green up to the threshold and yellow or red only above it: $c"
ab screenshot "$OUT/compare-peaking.png" >/dev/null 2>&1
check_errors

# --- switch: only the gains change, both keep running ------------------------------------------------
step="switch"
blocksA=$(ab eval "window.__owlCompare.a.stats.blocks" 2>&1)
blocksB=$(ab eval "window.__owlCompare.b.stats.blocks" 2>&1)
ab click '.compare-side-b .compare-side-name' >/dev/null 2>&1 || fail "no B title"
wait_for "JSON.stringify(window.__owlCompare.gains()) === '{\"A\":0,\"B\":1}'" "the output to move to B"
expect_text '.compare-output' "Output: B"
[ "$(pressed)" = '"B"' ] || fail "B is not the selected side: $(pressed)"
wait_for "window.__owlCompare.a.stats.blocks > $blocksA + 3 && window.__owlCompare.b.stats.blocks > $blocksB + 3" "both patches to keep running"
ab screenshot "$OUT/play-compare-b.png" >/dev/null 2>&1
ab press KeyB >/dev/null 2>&1 || ab press b >/dev/null 2>&1
wait_for "JSON.stringify(window.__owlCompare.gains()) === '{\"A\":1,\"B\":0}'" "the shortcut to move the output back to A"
expect_text '.compare-output' "Output: A"
ab screenshot "$OUT/play-compare-a.png" >/dev/null 2>&1
ab click '.compare-pick-b' >/dev/null 2>&1
wait_for "window.__owlCompare.gains().B === 1" "B again"
check_errors

# --- the Play tab's functions and bottom row, without MIDI or CONNECT, SHARE and RECORD -------
step="play functions"
for sel in '.toggle-sound' '.audio-input-selector .mini-player' '.midi-keyboard svg' '.midi-keyboard-mode-icon' \
           '.midi-keyboard-sustain' '.midi-keyboard-transpose' '.play-meter-row .play-displays' '.play-display-minimise'; do
  [ "$(ab eval "String(!!document.querySelector('$sel'))" 2>&1)" = '"true"' ] || fail "the Compare tab has no $sel"
done
for sel in '.share-button' '.share-url' '.toggle-midi' '.connect-device' '.record-clip'; do
  [ "$(ab eval "String(!!document.querySelector('$sel'))" 2>&1)" = '"false"' ] || fail "the Compare tab has $sel"
done
ab screenshot "$OUT/compare-desktop.png" >/dev/null 2>&1
ab set viewport 390 1400 >/dev/null 2>&1
ab screenshot "$OUT/compare-phone.png" >/dev/null 2>&1
ab set viewport 1280 1300 >/dev/null 2>&1
check_errors

# --- the link opens with sound off, then compares on the shared side --------------------------------------
step="open the link"
visit "patch/$PATCH?cmp=$OTHER&side=b#Compare"
wait_for "!!document.querySelector('.play-buttons')" "the Compare tab"
expect_text '.toggle-sound' "SOUND"
[ "$(ab eval "document.querySelector('.toggle-sound').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "SOUND is on in a link that has not enabled it"
expect_text '.compare-pending' "$OTHER"
[ "$(ab eval "String(!!document.querySelector('.compare-active') || !!window.__owlCompare)" 2>&1)" = '"false"' ] || fail "the compare started before sound was enabled"
enable_sound
wait_for "!!document.querySelector('.compare-active')" "the shared compare to start"
expect_text '.compare-output' "Output: B"
wait_for "window.__owlCompare.gains().B === 1" "B to be heard"
check_errors

# --- to the Play tab and back: the sound stays on, the keyboard mode too -----------------
step="tabs keep the sound"
tab() { ab eval "[...document.querySelectorAll('ul.tab-nav li')].find(l => l.textContent === '$1').click()" >/dev/null 2>&1; }
ab click '.midi-keyboard-mode-icon[aria-label=Saw]' >/dev/null 2>&1 || fail "no Saw mode"
tab Play
wait_for "!document.querySelector('.compare')" "the Play tab"
[ "$(ab eval "String(!!window.__owlCompare)" 2>&1)" = '"false"' ] || fail "compare state left behind"
expect_text '.toggle-sound' "STOP"
before=$(ab eval "window.__owlPatchAudio.stats.blocks" 2>&1)
wait_for "window.__owlPatchAudio.stats.blocks > $before + 3" "the first patch to keep running on the Play tab"
[ "$(ab eval "document.querySelector('.midi-keyboard-mode-icon[aria-pressed=true]').getAttribute('aria-label')" 2>&1)" = '"Saw"' ] || fail "the keyboard mode changed on the Play tab"
tab Compare
wait_for "!!document.querySelector('.compare-active')" "the compare to run again on the Compare tab"
expect_text '.toggle-sound' "STOP"
expect_text '.compare-side-b .compare-side-name' "Synthetic Pd Delay"
[ "$(ab eval "document.querySelector('.midi-keyboard-mode-icon[aria-pressed=true]').getAttribute('aria-label')" 2>&1)" = '"Saw"' ] || fail "the keyboard mode changed on the Compare tab"
check_errors

# --- a patch with no web build fails clearly and leaves the first one running -----------------------------
step="no web build"
ab click '.compare-side-b .compare-change' >/dev/null 2>&1 || fail "no Change link for side B"
ab fill '.compare-side-b .compare-search' 'gen' >/dev/null 2>&1
wait_for "document.querySelectorAll('.compare-result').length === 1" "one match for 'gen'"
ab click ".compare-result[data-seo-name=Synthetic_Gen_Filter]" >/dev/null 2>&1 || fail "no result to pick"
wait_for "!!document.querySelector('.compare-error')" "the error"
expect_text '.compare-error' "has no web build"
expect_text '.compare-error' "first patch is still playing"
before=$(ab eval "window.__owlPatchAudio.stats.blocks" 2>&1)
wait_for "window.__owlPatchAudio.stats.blocks > $before + 3" "the first patch to keep running"
ab console --clear >/dev/null 2>&1
check_errors

# --- an old link, and a link to a patch that does not exist --------------------------------------------------
step="old and broken links"
visit "patch/$PATCH?p0=64&input=none#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
[ "$(ab eval "String(!!document.querySelector('.compare-pending'))" 2>&1)" = '"false"' ] || fail "an old link shows a compare"
visit "patch/$PATCH?cmp=No_Such_Patch#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Compare tab"
wait_for "document.querySelector('ul.tab-nav li.active').textContent === 'Compare'" "an old link with a compare to open the Compare tab"
enable_sound
wait_for "!!document.querySelector('.compare-error')" "the error for a missing patch"
expect_text '.compare-error' "no patch called No_Such_Patch"
ab console --clear >/dev/null 2>&1
ab errors --clear >/dev/null 2>&1

if [ $status -eq 0 ]; then echo "compare smoke ok (screenshots in $OUT)"; else echo "compare smoke FAILED (screenshots in $OUT)"; fi
exit $status
