#!/bin/sh
# Browser smoke of the Device page against the fixture mock, with Web MIDI stubbed with two OWL devices:
# Connect asks which device and connects none before the choice; the chosen device is the one connected;
# Disconnect shows only while connected and returns the page to not connected; the device information (a
# long error text, the UUID, the firmware) keeps the page's font and stays inside its box without
# overlapping its labels; the Settings tab shows what the device reports read-only, offers the codec settings of
# the device, changes the block size with its latency and sends a setting as a configuration message.
#
#   test/smoke-device-page.sh      (builds spa/dist if missing; screenshots in test/out/device-page)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/device-page"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${OPL_SESSION:-local}-device"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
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
  ab console --clear >/dev/null 2>&1
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

is() {
  [ "$(ab eval "String($1)" 2>&1)" = '"true"' ] || fail "$2"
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
ab errors --clear >/dev/null 2>&1
ab open "$BASE/device" >/dev/null 2>&1 || { echo "could not open the Device page"; exit 1; }

# Two OWL devices; window.__midi.reply(port, command, text) delivers a sysex reply from a device.
STUB="(() => { window.MIDIOutput = window.MIDIOutput || class {}; window.MIDIInput = window.MIDIInput || class {}; const sent = { o1: 0, o2: 0 }; const inp = (id, n) => { const p = { id, name: n, state: 'connected', onmidimessage: null, onstatechange: null }; Object.setPrototypeOf(p, window.MIDIInput.prototype); return p; }; const out = (id, n) => { const o = { id, name: n, state: 'connected', send: d => { sent[id]++; window.__midi.log.push(Array.from(d)); } }; Object.setPrototypeOf(o, window.MIDIOutput.prototype); return o; }; const i1 = inp('p1', 'OWL-MIDI-1'), i2 = inp('p2', 'OWL-MIDI-2'); const access = { inputs: new Map([['p1', i1], ['p2', i2]]), outputs: new Map([['o1', out('o1', 'OWL-MIDI-1')], ['o2', out('o2', 'OWL-MIDI-2')]]), onstatechange: null }; window.__midi = { log: [], sent, reply: (port, cmd, text) => port.onmidimessage({ data: [0xF0, 0x7d, 0x52, cmd].concat(Array.from(text).map(c => c.charCodeAt(0)), [0xF7]) }), inputs: { p1: i1, p2: i2 } }; navigator.requestMIDIAccess = () => Promise.resolve(access); return 1; })()"

step="not connected"
wait_for "[...document.querySelectorAll('.owl-device-control button')].some(b => b.textContent.startsWith('Connect'))" "the Connect button"
ab eval "$STUB" >/dev/null 2>&1 || fail "could not stub Web MIDI"
is "![...document.querySelectorAll('button')].some(b => b.textContent === 'Disconnect')" "Disconnect is shown while no device is connected"

step="choose the device"
ab find role button click --name "Connect to Device" >/dev/null 2>&1 || fail "no Connect button"
wait_for "document.querySelectorAll('.device-choice-option').length === 2" "the question with two devices"
is "[...document.querySelectorAll('.device-choice-option')].map(b => b.textContent).join() === 'OWL-MIDI-1,OWL-MIDI-2'" "the question does not list the two devices"
is "window.__midi.sent.o1 === 0 && window.__midi.sent.o2 === 0 && !document.querySelector('.disconnect-device')" "a device was connected before the choice"
ab screenshot "$OUT/device-choose.png" >/dev/null 2>&1
ab click '.device-choice-option:nth-child(3)' >/dev/null 2>&1 || fail "could not choose OWL-MIDI-2"
wait_for "!!document.querySelector('.disconnect-device')" "the device to connect"
is "!document.querySelector('.device-choice') && window.__midi.sent.o2 > 0 && window.__midi.sent.o1 === 0" "the chosen device (OWL-MIDI-2) is not the one connected"
check_errors

step="device information"
LONG="Error: patch_program_exception_in_a_very_long_unbroken_error_text_that_does_not_fit_the_box_at_all_0123456789_abcdefghijklmnopqrstuvwxyz"
ab eval "(p => { window.__midi.reply(p, 0x30, '$LONG'); window.__midi.reply(p, 0x21, '0a1b2c3d-4e5f-6789-abcd-ef0123456789-0a1b2c3d4e5f67890a1b2c3d4e5f6789'); window.__midi.reply(p, 0x20, 'OWL Modular v21.2'); return 1; })(window.__midi.inputs.p2)" >/dev/null 2>&1
wait_for "document.querySelectorAll('.owl-device-stats .device-value').length === 3" "the device information"
is "!document.querySelector('.owl-device-stats code') && document.querySelectorAll('.tab-content code, .owl-device-control code').length === 0" "device information is still in a code element"
is "[...document.querySelectorAll('.owl-device-stats .device-value')].every(v => !/mono|courier|consolas/i.test(getComputedStyle(v).fontFamily) && getComputedStyle(v).backgroundColor === 'rgba(0, 0, 0, 0)')" "device information is in a monospace font or on a coloured box"
# Every value stays inside the Device Status tile, and no value runs into a label.
is "(() => { const tile = document.querySelector('.owl-device-stats').closest('[class*="device-page-tile"]').getBoundingClientRect(); const vals = [...document.querySelectorAll('.owl-device-stats .device-value')]; return vals.every(v => [...v.getClientRects()].every(r => r.left >= tile.left && r.right <= tile.right + 0.5)); })()" "a value is wider than its box"
is "(() => { const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5; const labels = [...document.querySelectorAll('.owl-device-stats p > span:not(.device-value)')].flatMap(l => [...l.getClientRects()]); const vals = [...document.querySelectorAll('.owl-device-stats .device-value')].flatMap(v => [...v.getClientRects()]); return labels.length === 3 && !labels.some(l => vals.some(v => hit(l, v))); })()" "a value overlaps a label"
is "(() => { const t = document.querySelector('.owl-device-stats').closest('[class*="device-page-tile"]'); return t.scrollWidth <= t.clientWidth; })()" "the Device Status box overflows sideways"
ab screenshot "$OUT/device-information.png" >/dev/null 2>&1
check_errors

step="settings tab"
ab eval "(() => { [...document.querySelectorAll('.tab-nav li')].find(li => li.textContent === 'Settings').click(); return 1; })()" >/dev/null 2>&1 || fail "no Settings tab"
wait_for "document.body.textContent.includes('Waiting for the device to report its settings')" "the Settings tab"
is "window.__midi.log.some(m => m.length === 3 && (m[0] & 0xF0) === 0xB0 && m[1] === 67 && m[2] === 3)" "the settings were not requested with controller 67 and value 3"
ab eval "(p => { const r = (n, v) => window.__midi.reply(p, 0x03, n + v); r('FS', 'bb80'); r('BD', '18'); r('DF', '0'); r('BS', '40'); r('BY', '0'); r('SW', '1'); r('PC', '1'); r('BL', '1'); r('IO', '-800'); r('IS', '-1000'); r('OO', '800'); r('OS', '-1000'); return 1; })(window.__midi.inputs.p2)" >/dev/null 2>&1
wait_for "document.body.textContent.includes('48000 Hz')" "the reported settings"
rowtext() { ab eval "(() => { const tr = [...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === '$1'); return tr ? tr.textContent : ''; })()" 2>&1; }
case "$(rowtext 'Bootloader lock')" in *"On"*) ;; *) fail "the bootloader lock is not shown as reported";; esac
case "$(rowtext 'Block size')" in *"64 samples"*) ;; *) fail "the block size is not shown as reported";; esac
is "(() => { const tr = [...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === 'Sample rate'); return !tr.querySelector('button, input, select'); })()" "a reported setting has a control"
# What the device cannot report has controls and no value.
is "['Input gain', 'Output gain', 'MIDI input channel', 'MIDI output channel', 'Input high-pass filter'].every(l => { const tr = [...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === l); return tr && !tr.querySelector('.device-value') && /does not report/.test(tr.textContent); })" "a setting the device cannot report is shown as a value, or is missing for the OWL Modular"
ab eval "(() => { [...[...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === 'Codec bypass').querySelectorAll('button')].find(b => b.textContent === 'Switch on').click(); return 1; })()" >/dev/null 2>&1
is "window.__midi.log.some(m => String.fromCharCode(...m.slice(4, -1)) === 'BY1' && m[3] === 3)" "Switch on did not send the bypass setting"
# Block size: the control, the latency of each size, and the change sent as a configuration message.
is "(() => { const tr = [...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === 'Block size'); return !!tr.querySelector('select') && !!tr.querySelector('button'); })()" "the block size has no control"
is "[...document.querySelectorAll('tr')].some(t => t.firstChild.textContent === '64 samples (current)' && t.lastChild.textContent === '1.33 ms')" "the latency of the current block size is not shown"
is "document.body.textContent.includes('One block of output')" "the latency does not say what it counts"
ab eval "(() => { const sel = [...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === 'Block size').querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '128'); sel.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()" >/dev/null 2>&1
ab eval "(() => { [...[...document.querySelectorAll('tr')].find(t => t.firstChild.textContent === 'Block size').querySelectorAll('button')].find(b => b.textContent === 'Set').click(); return 1; })()" >/dev/null 2>&1
is "window.__midi.log.some(m => String.fromCharCode(...m.slice(4, -1)) === 'BS80' && m[3] === 3)" "Set did not send the block size setting"
ab screenshot --full "$OUT/device-settings.png" >/dev/null 2>&1
check_errors

step="disconnect"
ab click '.disconnect-device' >/dev/null 2>&1 || fail "no Disconnect button"
wait_for "!document.querySelector('.disconnect-device') && [...document.querySelectorAll('.owl-device-control button')].some(b => b.textContent === 'Connect to Device')" "the page to be not connected with Connect available"
is "document.querySelectorAll('.owl-device-stats .device-value').length === 0 && !document.querySelector('.tab-content table')" "device information is still shown after Disconnect"
ab screenshot "$OUT/device-disconnected.png" >/dev/null 2>&1
check_errors

[ $status -eq 0 ] && echo "device-page smoke ok"
exit $status
