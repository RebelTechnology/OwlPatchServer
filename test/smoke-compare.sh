#!/bin/sh
# Browser smoke of the A/B compare (DEL15) against the fixture mock (test/spa-server.js): on a patch's Compare tab with
# sound on, pick a second patch, switch A/B (output routing follows, both patches keep running), share the compare,
# open the link (sound off until enabled, then the compare starts on the shared side), a patch with no web build
# fails clearly, and leave compare.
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

# --- no compare before the sound is on -------------------------------------------------------------
step="picker needs sound"
visit "patch/$PATCH#Compare"
wait_for "!!document.querySelector('.play-buttons')" "the Compare tab"
[ "$(ab eval "String(!!document.querySelector('.play-displays'))" 2>&1)" = '"false"' ] || fail "the Compare tab shows meters"
expect_text '.compare-picker' "Turn SOUND on to compare"
[ "$(ab eval "String(!!document.querySelector('.compare-search'))" 2>&1)" = '"false"' ] || fail "the picker is offered without sound"
check_errors

# --- pick a second patch ---------------------------------------------------------------------------
step="pick"
enable_sound
wait_for "!!document.querySelector('.compare-search')" "the compare picker"
ab fill '.compare-search' 'pd del' >/dev/null 2>&1 || fail "no search field"
wait_for "document.querySelectorAll('.compare-result').length === 1" "one match for 'pd del'"
expect_text '.compare-results' "Synthetic Pd Delay"
ab screenshot "$OUT/play-compare-picker.png" >/dev/null 2>&1
ab click ".compare-result[data-seo-name=$OTHER]" >/dev/null 2>&1 || fail "no result to pick"
wait_for "!!document.querySelector('.compare-active')" "the compare to start"
wait_for "window.__owlCompare && window.__owlCompare.b.stats.blocks > 3" "the second patch to process audio"
expect_text '.compare-side-a' "Synthetic Gain"
expect_text '.compare-side-b' "Synthetic Pd Delay"
expect_text '.compare-side-a .compare-indicator' "Heard"
expect_text '.compare-side-b .compare-indicator' "Muted"
expect_text '.compare-output' "Output: A"
[ "$(gains)" = '"{\"A\":1,\"B\":0}"' ] || fail "unexpected gains after starting: $(gains)"
[ "$(ab eval "document.querySelectorAll('.compare-side-a .param-wrapper, .compare-side-a input, .compare-side-a [class*=arameter]').length > 0" 2>&1)" = 'true' ] || fail "side A shows no parameter controls"
[ "$(ab eval "document.querySelectorAll('.compare-side-b input[type=range]').length" 2>&1)" = '1' ] || fail "side B does not show its parameters"
check_errors

# --- switch: only the gains change, both keep running ------------------------------------------------
step="switch"
blocksA=$(ab eval "window.__owlCompare.a.stats.blocks" 2>&1)
blocksB=$(ab eval "window.__owlCompare.b.stats.blocks" 2>&1)
ab click '.compare-pick-b' >/dev/null 2>&1 || fail "no B button"
wait_for "JSON.stringify(window.__owlCompare.gains()) === '{\"A\":0,\"B\":1}'" "the output to move to B"
expect_text '.compare-output' "Output: B"
expect_text '.compare-side-b .compare-indicator' "Heard"
expect_text '.compare-side-a .compare-indicator' "Muted"
wait_for "window.__owlCompare.a.stats.blocks > $blocksA + 3 && window.__owlCompare.b.stats.blocks > $blocksB + 3" "both patches to keep running"
ab screenshot "$OUT/play-compare-b.png" >/dev/null 2>&1
ab press KeyB >/dev/null 2>&1 || ab press b >/dev/null 2>&1
wait_for "JSON.stringify(window.__owlCompare.gains()) === '{\"A\":1,\"B\":0}'" "the shortcut to move the output back to A"
expect_text '.compare-output' "Output: A"
ab screenshot "$OUT/play-compare-a.png" >/dev/null 2>&1
ab click '.compare-pick-b' >/dev/null 2>&1
wait_for "window.__owlCompare.gains().B === 1" "B again"
check_errors

# --- the share link carries the second patch and the side -----------------------------------------------
step="share"
ab eval "navigator.clipboard.writeText = t => Promise.resolve(); 1" >/dev/null 2>&1
ab click '.share-button' >/dev/null 2>&1 || fail "no Share button"
wait_for "!!document.querySelector('.share-url')" "the link"
got=$(ab eval "document.querySelector('.share-url').value" 2>&1)
printf '%s' "$got" | grep -qF "cmp=$OTHER&side=b#Compare" || fail "the link does not carry the compare: $got"
check_errors

# --- the link opens with sound off, then compares on the shared side --------------------------------------
step="open the link"
visit "patch/$PATCH?cmp=$OTHER&side=b#Compare"
wait_for "!!document.querySelector('.play-buttons')" "the Compare tab"
expect_text '.toggle-sound' "SOUND"
[ "$(ab eval "document.querySelector('.toggle-sound').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "SOUND is on in a link that has not enabled it"
expect_text '.compare-pending' "$OTHER"
[ "$(ab eval "String(!!document.querySelector('.compare-active') || !!window.__owlCompare)" 2>&1)" = '"false"' ] || fail "the compare started before sound was enabled"
ab click '.share-button' >/dev/null 2>&1
wait_for "!!document.querySelector('.share-url')" "the link"
got=$(ab eval "document.querySelector('.share-url').value" 2>&1)
printf '%s' "$got" | grep -qF "cmp=$OTHER&side=b" || fail "a link not yet started lost its compare: $got"
enable_sound
wait_for "!!document.querySelector('.compare-active')" "the shared compare to start"
expect_text '.compare-output' "Output: B"
wait_for "window.__owlCompare.gains().B === 1" "B to be heard"
check_errors

# --- leave compare ----------------------------------------------------------------------------------------
step="leave"
ab click '.compare-leave' >/dev/null 2>&1 || fail "no Leave compare button"
wait_for "!document.querySelector('.compare-active') && !!document.querySelector('.compare-search')" "the single patch to return"
[ "$(ab eval "String(!!window.__owlCompare)" 2>&1)" = '"false"' ] || fail "compare state left behind"
before=$(ab eval "window.__owlPatchAudio.stats.blocks" 2>&1)
wait_for "window.__owlPatchAudio.stats.blocks > $before + 3" "the first patch to keep running"
ab click '.share-button' >/dev/null 2>&1
wait_for "!!document.querySelector('.share-url')" "the link"
got=$(ab eval "document.querySelector('.share-url').value" 2>&1)
printf '%s' "$got" | grep -q "cmp=" && fail "the link still has the compare after leaving: $got"
check_errors

# --- a patch with no web build fails clearly and leaves the first one running -----------------------------
step="no web build"
ab fill '.compare-search' 'gen' >/dev/null 2>&1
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
