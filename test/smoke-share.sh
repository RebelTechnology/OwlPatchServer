#!/bin/sh
# Browser smoke of shareable links and parameter sync (DEL15) against the fixture mock (test/spa-server.js): the
# Play tab has a Share control that builds a link with the knob values and audio input; opening such a link
# applies them with sound and MIDI still off; connecting a device sends every parameter value to it.
#
#   test/smoke-share.sh      (builds spa/dist if missing; screenshots in test/out/share)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/share"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-share"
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

PATCH=Publish_Ready
PATCH_ID=0123456789abcdef01234568

ab set viewport 1280 1100 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "$BASE/" >/dev/null 2>&1


# --- the Share control ---------------------------------------------------------------------
step="share control"
visit "patch/$PATCH#Play"
wait_for "!!document.querySelector('.share-button')" "the Share button"
ab eval "navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }; 1" >/dev/null 2>&1
ab click '.share-button' >/dev/null 2>&1 || fail "no Share button"
wait_for "!!document.querySelector('.share-message')" "the confirmation"
expect_text '.share-message' "copied"
got=$(ab eval "document.querySelector('.share-url').value" 2>&1)
printf '%s' "$got" | grep -qF "/patch/$PATCH?p0=0#Play" || fail "unexpected link: $got"
ab screenshot "$OUT/play-share-control.png" >/dev/null 2>&1
check_errors

# --- a shared link: values applied, sound and MIDI off, input ignored until sound is on -----
step="shared link"
visit "patch/$PATCH?p0=64&p1=500&zz=1&input=gtr-jazz#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
wait_for "/64/.test(document.body.innerText)" "the knob value 64"
expect_text '.toggle-sound' "SOUND"
[ "$(ab eval "document.querySelector('.toggle-sound').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "SOUND is on in a shared link"
expect_text '.connect-device' "CONNECT"
# The mini player is on the Play tab with the sound off (issue99), and is not playing the shared input yet.
[ "$(ab eval "String(document.querySelectorAll('.mini-player').length)" 2>&1)" = '"1"' ] || fail "the audio input player is not shown before sound is enabled"
[ "$(ab eval "String(document.querySelector('.mini-player-track').classList.contains('playing'))" 2>&1)" = '"false"' ] || fail "the shared audio input plays before sound is enabled"
ab click '.share-button' >/dev/null 2>&1
wait_for "!!document.querySelector('.share-url')" "the link"
got=$(ab eval "document.querySelector('.share-url').value" 2>&1)
printf '%s' "$got" | grep -qF "/patch/$PATCH?p0=64&input=gtr-jazz#Play" || fail "the shared values were not kept: $got"
ab screenshot "$OUT/shared-link-opened.png" >/dev/null 2>&1
check_errors

# --- connecting a device sends every parameter ---------------------------------------------
step="sync on connect"
visit "patch/$PATCH?p0=64#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
ab eval "(() => { window.MIDIOutput = window.MIDIOutput || class {}; window.__sent = []; const inp = { id: 'p1', name: 'OWL-MIDI-1', state: 'connected' }; const out = { id: 'o1', name: 'OWL-MIDI-1', state: 'connected', send: m => window.__sent.push(Array.from(m)) }; Object.setPrototypeOf(out, window.MIDIOutput.prototype); const access = { inputs: new Map([['p1', inp]]), outputs: new Map([['o1', out]]), onstatechange: null }; navigator.requestMIDIAccess = () => Promise.resolve(access); return 1; })()" >/dev/null 2>&1 || fail "could not stub Web MIDI"
wait_for "!document.querySelector('.connect-device').disabled" "the Connect button"
ab click '.connect-device' >/dev/null 2>&1 || fail "no Connect button"
# 64 percent is 81 on the device's 0 to 127 scale
wait_for "window.__sent.some(m => m[0] === 0xB0 && m[2] === 81)" "the knob value to be sent to the device"
# The device is connected: CONNECT has become the MIDI toggle, off until pressed.
wait_for "!document.querySelector('.connect-device') && !!document.querySelector('.toggle-midi')" "CONNECT to turn into MIDI"
[ "$(ab eval "document.querySelector('.toggle-midi').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "MIDI is on before it is pressed"
check_errors

if [ $status -eq 0 ]; then echo "share smoke ok (screenshots in $OUT)"; else echo "share smoke FAILED (screenshots in $OUT)"; fi
exit $status
