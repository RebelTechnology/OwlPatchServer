#!/bin/sh
# Browser smoke of RECORD (DEL15) against the fixture mock (test/spa-server.js), on the synthetic web patch:
# with sound on, the Play tab records the emulator output, stops, and plays the clip back; the patch's author keeps
# it as the patch preview (offered on the About tab); another user can record and listen but not keep.
#
#   test/smoke-record-clip.sh      (builds spa/dist if missing; screenshots in test/out/record-clip)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/record-clip"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-clip"
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=30000}"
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

# Signs in as the mock user: owner (the author of the web patch) or other.
sign_in() {
  ab eval "document.cookie = 'mock_user=$1; path=/'; 1" >/dev/null 2>&1
}

enable_sound() {
  wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "an enabled SOUND button"
  ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
  wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the patch to process audio"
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
PREVIEW_AUDIO='.patch-preview-audio-player'

ab set viewport 1280 1100 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "$BASE/" >/dev/null 2>&1

# --- another user: records and listens, cannot keep -------------------------------------------
step="other user records"
sign_in other
visit "patch/$PATCH#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
enable_sound
wait_for "!!document.querySelector('.record-start') && !document.querySelector('.record-start').disabled" "the RECORD button"
expect_text ".record-clip" "RECORD"
ab screenshot "$OUT/play-record-control.png" >/dev/null 2>&1
# Discard drops the recording: nothing is left to play, save or keep.
ab click '.record-start' >/dev/null 2>&1 || fail "no RECORD button"
wait_for "!!document.querySelector('.record-clip.recording') && !!document.querySelector('.record-save') && !!document.querySelector('.record-discard')" "Save and Discard while recording"
ab click '.record-discard' >/dev/null 2>&1 || fail "no Discard button"
wait_for "!document.querySelector('.record-clip.recording') && !document.querySelector('audio.record-audio') && !document.querySelector('.record-result')" "Discard to leave nothing"
# Save writes a file: the download is caught instead of written.
ab eval "window.__saved = null; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__saved = { href: this.href, name: this.download }; }; 1" >/dev/null 2>&1
ab click '.record-start' >/dev/null 2>&1 || fail "no RECORD button"
wait_for "!!document.querySelector('.record-clip.recording') && /Recording/.test(document.querySelector('.record-state').textContent)" "the recording state"
wait_for "/Recording [1-9]/.test(document.querySelector('.record-state').textContent)" "the recording time to count up"
ab click '.record-save' >/dev/null 2>&1 || fail "no Save button while recording"
wait_for "!!document.querySelector('audio.record-audio')" "the recorded clip"
wait_for "!!window.__saved && /-clip\\.(webm|ogg|m4a)$/.test(window.__saved.name) && window.__saved.href.indexOf('blob:') === 0" "the clip to be written to a file"
wait_for "(a => a && a.src.indexOf('blob:') === 0)(document.querySelector('audio.record-audio'))" "a clip to play back"
ab eval "document.querySelector('audio.record-audio').play().catch(() => {}); 1" >/dev/null 2>&1
wait_for "(a => a && a.readyState >= 1 && a.duration > 0.5)(document.querySelector('audio.record-audio'))" "the clip to have a length"
[ "$(ab eval "String(!!document.querySelector('.record-keep'))" 2>&1)" = '"false"' ] || fail "another user is offered Keep as preview"
ab screenshot "$OUT/play-recorded-other.png" >/dev/null 2>&1
check_errors

# --- the owner keeps the clip as the patch preview --------------------------------------------
step="owner keeps the clip"
sign_in owner
visit "patch/$PATCH#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
enable_sound
wait_for "!!document.querySelector('.record-start') && !document.querySelector('.record-start').disabled" "the RECORD button"
ab eval "HTMLAnchorElement.prototype.click = function () {}; 1" >/dev/null 2>&1
ab click '.record-start' >/dev/null 2>&1 || fail "no RECORD button"
wait_for "/Recording [1-9]/.test(document.querySelector('.record-state').textContent)" "the recording time to count up"
ab click '.record-save' >/dev/null 2>&1 || fail "no Save button while recording"
wait_for "!!document.querySelector('.record-keep')" "Keep as preview"
ab screenshot "$OUT/play-recorded-keep.png" >/dev/null 2>&1
ab click '.record-keep' >/dev/null 2>&1 || fail "no Keep as preview button"
wait_for "/Saved as the preview/.test(document.querySelector('.record-clip').textContent)" "the clip to be kept"
got=$(ab eval "fetch('/api/patch/?seoName=$PATCH').then(r=>r.json()).then(j=>j.result.previewAudioUrl)" 2>&1)
printf '%s' "$got" | grep -q 'preview-audio?v=' || fail "the patch has no preview audio URL: $got"
check_errors

# --- the About tab offers it as the preview, to anybody -----------------------------------------
step="About offers the preview"
ab click ".tab-nav li:nth-child(1)" >/dev/null 2>&1 || fail "no About tab"
wait_for "!!document.querySelector('$PREVIEW_AUDIO')" "the preview audio on the About tab"
expect_text '.patch-preview-audio' "Preview"
size=$(ab eval "fetch(document.querySelector('$PREVIEW_AUDIO').src).then(r=>r.blob()).then(b=>String(b.size))" 2>&1)
printf '%s' "$size" | grep -q '"0"' && fail "the kept preview is empty"
expect_text '.patch-preview-audio' "Remove preview"
ab screenshot "$OUT/about-preview.png" >/dev/null 2>&1
check_errors

step="anonymous sees the preview"
ab eval "document.cookie = 'mock_user=; path=/; max-age=0'; 1" >/dev/null 2>&1
visit "patch/$PATCH"
wait_for "!!document.querySelector('$PREVIEW_AUDIO')" "the preview audio for an anonymous visitor"
[ "$(ab eval "String(!!document.querySelector('.patch-preview-audio-remove'))" 2>&1)" = '"false"' ] || fail "an anonymous visitor can remove the preview"
check_errors

if [ $status -eq 0 ]; then echo "record-clip smoke ok (screenshots in $OUT)"; else echo "record-clip smoke FAILED (screenshots in $OUT)"; fi
exit $status
