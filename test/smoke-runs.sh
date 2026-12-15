#!/bin/sh
# Browser smoke of the device runs against the fixture mock (test/spa-server.js): on the Play tab a
# signed-in user with a connected device (a Web MIDI stub that answers a status message with CPU and memory)
# gets Works and Fails buttons and a note field and reports a run; the patch page then shows the badge with the
# compiler, and a note when the CPU rose after a compiler change. Anonymous users get no buttons.
#
#   test/smoke-runs.sh      (builds spa/dist if missing; screenshots in test/out/runs)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/runs"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-runs"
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

# --- anonymous: no report buttons ---------------------------------------------------------
step="anonymous"
visit "patch/$PATCH#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
[ "$(ab eval "String(document.querySelectorAll('.report-run').length)" 2>&1)" = '"0"' ] || fail "an anonymous user sees the report buttons"
check_errors

# --- signed in, with a device: report a run ----------------------------------------------
step="report a run"
ab eval "document.cookie = 'mock_user=1; path=/'" >/dev/null 2>&1
visit "patch/$PATCH#Play"
wait_for "!!document.querySelector('.play-buttons')" "the Play tab"
# A Web MIDI stub with one OWL port; a status message is answered by hand below.
ab eval "(() => { window.MIDIOutput = window.MIDIOutput || class {}; const inp = { id: 'p1', name: 'OWL-MIDI-1', state: 'connected' }; const out = { id: 'o1', name: 'OWL-MIDI-1', state: 'connected', send: () => {} }; Object.setPrototypeOf(out, window.MIDIOutput.prototype); const access = { inputs: new Map([['p1', inp]]), outputs: new Map([['o1', out]]), onstatechange: null }; window.__midi = { inp, access }; navigator.requestMIDIAccess = () => Promise.resolve(access); return 1; })()" >/dev/null 2>&1 || fail "could not stub Web MIDI"
wait_for "!document.querySelector('.connect-device').disabled" "the Connect button"
ab click '.connect-device' >/dev/null 2>&1 || fail "no Connect button"
wait_for "!!window.__midi.inp.onmidimessage" "the device input to be listened to"
# The question comes only once the patch was tried on the device: Load, in the header beside the star.
[ "$(ab eval "String(document.querySelectorAll('.report-run').length)" 2>&1)" = '"0"' ] || fail "report buttons before Load or Store"
[ "$(ab eval "String(!!document.querySelector('.owl-device-control .device-load'))" 2>&1)" = '"false"' ] || fail "a Load button in the Play tab's body"
ab click '.owl-device-buttons .device-load' >/dev/null 2>&1 || fail "no Load button in the header"
ab eval "window.scrollTo(0, 0); 1" >/dev/null 2>&1
ab screenshot "$OUT/header-load-store.png" >/dev/null 2>&1
wait_for "document.querySelectorAll('.report-run').length === 1" "the report buttons after Load"
# The device answers the status request: CPU: 38% Memory: 12345.
ab eval "(() => { const t = 'CPU: 38% Memory: 12345'; window.__midi.inp.onmidimessage({ data: Uint8Array.from([0xF0, 0x7D, 0x52, 0x24, ...[...t].map(c => c.charCodeAt(0)), 0xF7]) }); return 1; })()" >/dev/null 2>&1
wait_for "!!document.querySelector('.owl-device-usage')" "the CPU and memory read from the device"
expect_text '.owl-device-usage' "CPU/MEM"
expect_text '.owl-device-usage' "38% / 12KB"
expect_text '.report-run' "Works"
expect_text '.report-run' "Fails"
ab fill '.report-run-note' "Sounds great" >/dev/null 2>&1
ab screenshot "$OUT/play-report-buttons.png" >/dev/null 2>&1
ab click '.report-works' >/dev/null 2>&1 || fail "no Works button"
wait_for "!!document.querySelector('.report-run-message.ok')" "the report to be saved"
ab eval "fetch('/api/runs/$PATCH_ID').then(r => r.json()).then(j => { const r = j.result.runs[0]; return [r.result, r.device, r.cpu, r.mem, r.note, r.compiler].join('|'); })" 2>&1 | grep -qF 'works|OWL-MIDI-1|38|12345|Sounds great|OwlProgram v24.1' || fail "the run was not stored as reported"
check_errors

# --- the badge, and a note when the CPU rose after a compiler change ----------------------
step="badges"
visit "patch/$PATCH#About"
wait_for "!!document.querySelector('.run-badge')" "the badge"
expect_text '.run-badges' "Works on OWL-MIDI-1, 38% CPU"
expect_text '.run-badges' "OwlProgram v24.1"
[ "$(ab eval "String(document.querySelectorAll('.run-note').length)" 2>&1)" = '"0"' ] || fail "a note before any compiler change"
ab eval "fetch('/api/runs', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'x' }, body: JSON.stringify({ patchId: '$PATCH_ID', platform: 'OWL2', device: 'OWL-MIDI-1', cpu: 52, mem: 12345, result: 'works', mockCompiler: 'v24.2' }) }).then(r => r.status)" >/dev/null 2>&1
visit "patch/$PATCH#About"
wait_for "!!document.querySelector('.run-note')" "the note about the rise"
expect_text '.run-note' "CPU rose from 38% to 52%"
expect_text '.run-note' "OwlProgram v24.2"
ab screenshot "$OUT/patch-badges.png" >/dev/null 2>&1
check_errors

if [ $status -eq 0 ]; then echo "runs smoke ok (screenshots in $OUT)"; else echo "runs smoke FAILED (screenshots in $OUT)"; fi
exit $status
