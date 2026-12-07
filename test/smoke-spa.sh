#!/bin/sh
# Browser smoke of the built SPA against the fixture mock: the patch lists (latest,
# popular, an author, a tag, search), a patch page with every tab, the web audio preview,
# the sources (C++, multi-file, Pd, gen, a stored Pd file), the Pd editor route
# (/patch/<seoName>/editor, read-only when signed out), the not-found page, the device page, and
# the Vite dev server. Fails on page errors, console errors, missing content and wrong counts.
#
#   test/smoke-spa.sh            (from the repo root or anywhere; builds spa/dist if missing)
#
# Two fixture sets back the smoke. The list, search, filter, About-tab, device and login
# assertions run against the real API snapshot (test/fixtures/api, written by fetch.js) when it
# exists, so the smoke is proven on the real patch library; they fall back to the synthetic set
# otherwise. The web-audio preview and the source views need the uploaded sources and a web
# build, which the snapshot does not carry (fetch.js fetches only the API JSON; the live-site
# rules keep us from bulk-downloading sources), so that block always runs against the synthetic
# set (test/fixtures/synthetic), which has them. Expected counts come from the fixtures
# (test/smoke-spa-expect.js). Servers bind 127.0.0.1 on free ports; the browser is headless, in
# its own agent-browser session and container (named after $OPL_SESSION), closed on exit.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/smoke"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-smoke"
export OPL_SESSION
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

ab() { agent-browser --session "$SESSION" "$@"; }
enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }

status=0
step=""
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  # The agent-browser wrapper only removes its container when `close` is the first argument.
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

# Page errors and console errors since the last check; then clear both. An optional
# argument is a grep pattern of console errors the app logs on purpose at this step.
check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}

# expect_text <selector> <text>: the element's text contains <text> (case-insensitive,
# since the theme upper-cases some of it).
expect_text() {
  got=$(ab get text "$1" 2>&1) || { fail "no element $1"; return; }
  printf '%s' "$got" | grep -qiF -- "$2" || fail "$1 does not show '$2' (shows: $(printf '%s' "$got" | head -c 300))"
}

# expect_no_text <selector> <text>
expect_no_text() {
  got=$(ab get text "$1" 2>&1)
  printf '%s' "$got" | grep -qiF -- "$2" && fail "$1 shows '$2'"
}

# wait_for <js condition> <what>
wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

# visit <path under /> [base url]: a fresh page load (default base $BASE).
visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "${2:-$BASE}/$1" >/dev/null 2>&1 || fail "could not open $1"
}

# list_check <path> <count> <authors> [first name]: tiles and the counter after the list loads.
list_check() {
  step="list $1"
  visit "$1"
  wait_for "document.querySelectorAll('.patch-tile').length === $2" "$2 patch tiles"
  expect_text '#patch-counter' "$2 public patch"
  expect_text '#patch-counter' "by $3 author"
  [ -n "$PRIVATE_NAME" ] && expect_no_text '.content-container' "$PRIVATE_NAME"
  if [ -n "${4:-}" ]; then
    first=$(ab get text '.patch-tile .patch-title' 2>&1)
    [ "$first" = "$4" ] || fail "first patch is '$first', expected '$4'"
  fi
  check_errors
}

# --- build and serve ---------------------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi

# The main server serves the real API snapshot when it exists (auto), else the synthetic set;
# the list, search, filter, About, device and login sections run against it. The preview and
# the source views need sources and a web build, so they run against a second server pinned to
# the synthetic set (its expectations are read into SYN_* variables).
eval "$(node test/smoke-spa-expect.js auto)" || { echo "could not read the fixtures"; exit 1; }
eval "$(node test/smoke-spa-expect.js synthetic | sed 's/^/SYN_/')" || { echo "could not read the synthetic fixtures"; exit 1; }

node test/spa-server.js --fixtures auto --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 1; }
PORT=$(cat "$OUT/spa.port")
BASE="http://127.0.0.1:$PORT"
echo "SPA on $BASE ($FIXTURE_SET fixtures, $PUBLIC_COUNT public patches by $AUTHOR_TOTAL authors)"

node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa-syn.port" > "$OUT/spa-server-syn.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa-syn.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa-syn.port" ] || { echo "synthetic spa server did not start:"; cat "$OUT/spa-server-syn.log"; exit 1; }
SYNBASE="http://127.0.0.1:$(cat "$OUT/spa-syn.port")"
echo "synthetic SPA on $SYNBASE (for the preview and the source views)"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }

# --- lists -------------------------------------------------------------------------------
list_check "patches/latest" "$PUBLIC_COUNT" "$AUTHOR_TOTAL" "$LATEST_FIRST"
list_check "patches/popular" "$PUBLIC_COUNT" "$AUTHOR_TOTAL" "$POPULAR_FIRST"
list_check "patches/authors" "$PUBLIC_COUNT" "$AUTHOR_TOTAL"
expect_text '#filter-bar' "$AUTHOR"

# The old /patches/authors/<name> link resolves, now to the author page: the name, the
# author's public patches (no contact link: the fixture author has no community username).
step="author page $AUTHOR"
visit "patches/authors/$(enc "$AUTHOR")"
wait_for "document.querySelectorAll('#author-patches .patch-tile').length === $AUTHOR_COUNT" "$AUTHOR_COUNT patch tiles on the author page"
expect_text '#author-name' "$AUTHOR"
expect_no_text '#author-page' "To get in touch"
[ -n "$PRIVATE_NAME" ] && expect_no_text '#author-page' "$PRIVATE_NAME"
check_errors
# The SoundCloud and Bandcamp links of an author's profile: on the synthetic author that has
# them, with rel noopener noreferrer; absent on the one that has none (name only).
step="author links"
visit "patches/authors/$(enc 'Synthetic Author One')" "$SYNBASE"
wait_for "!!document.querySelector('#author-soundcloud a')" "the SoundCloud link"
wait_for "!!document.querySelector('#author-bandcamp a')" "the Bandcamp link"
ab eval "document.querySelector('#author-soundcloud a').href + ' ' + document.querySelector('#author-bandcamp a').href + ' ' + document.querySelector('#author-soundcloud a').rel + ' ' + document.querySelector('#author-bandcamp a').rel" 2>&1 \
  | grep -qF 'https://soundcloud.com/synthetic-author-one https://synthetic-author-one.bandcamp.com/ noopener noreferrer noopener noreferrer' \
  || fail "the author links or their rel are wrong"
ab screenshot "$OUT/author-links.png" >/dev/null 2>&1
check_errors
visit "patches/authors/$(enc 'Synthetic Author Two')" "$SYNBASE"
wait_for "!!document.querySelector('#author-name')" "the author page"
ab eval "String(!!document.querySelector('#author-soundcloud, #author-bandcamp'))" 2>&1 | grep -qF false || fail "links shown for an author that has none"
check_errors

list_check "patches/tags/$(enc "$TAG")" "$TAG_COUNT" "$TAG_AUTHORS"
expect_text '#filter-bar' "$TAG"

step="index redirect"
visit ""
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "/ did not go to patches/latest"
check_errors

step="search"
visit "patches/search"
wait_for "document.querySelector('.content-container input') !== null" "the search input"
ab fill '.content-container input' "$SEARCH_TERM" >/dev/null 2>&1 || fail "could not type in the search input"
wait_for "document.querySelectorAll('.patch-tile').length === $SEARCH_COUNT" "$SEARCH_COUNT search results for '$SEARCH_TERM'"
expect_text '#patch-counter' "$SEARCH_COUNT public patch"
check_errors

# --- a patch page, every tab ---------------------------------------------------------------
# About and Play (before sound is enabled) render from the patch detail alone, so they run against the main server
# (the real snapshot when present). Enabling sound (the web-audio preview) and the Code tab need the
# uploaded sources and a web build, which only the synthetic set has, so they run against the
# synthetic server ($SYNBASE), driven by the SYN_* expectations.
TAB='.patch-library > ul.tab-nav > li'
step="patch $ABOUT_SEO, About"
visit "patch/$(enc "$ABOUT_SEO")"
wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
expect_text '.patch-library' "$ABOUT_NAME"
expect_text "$TAB:nth-child(1)" "About"
for p in $(echo "$ABOUT_PARAMS" | tr ' |' '_ '); do expect_text '.white-box2' "$(echo "$p" | tr '_' ' ')"; done
[ -n "$ABOUT_SYSEX" ] && expect_text '.white-box2' "SysEx"
# The served build is labelled with its compiler; an anonymous user never sees a failed compile.
if [ -n "$ABOUT_SYSEX" ]; then
  expect_text '.white-box2' "with OwlProgram v24.1"
  expect_no_text '.white-box2' "compile failed"
fi
check_errors

step="patch $ABOUT_SEO, Play"
ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail "no Play tab"
# SOUND, CONNECT (MIDI once a device is connected), RECORD, RACK and SHARE; sound stays off until clicked.
wait_for "[...document.querySelectorAll('.play-buttons button')].map(b => b.textContent.trim()).join('|') === 'SOUND|CONNECT|RECORD|RACK|SHARE'" "the five Play buttons"
[ "$(ab eval "document.querySelector('.toggle-sound').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "SOUND is on at the start"
# The on-screen keyboard: octave transpose above the wheels, a minimise icon above the MIDI icon and a
# sustain pedal under the Saw icon; no Hide keyboard or Release button.
ab eval "String(['Octave down','Octave up','Minimise keyboard','MIDI','Sine','Saw','Sustain'].every(n => document.querySelector('.midi-keyboard [aria-label=\"' + n + '\"]')) && !/hide keyboard|release/i.test(document.querySelector('.midi-keyboard').textContent))" 2>&1 | grep -qF true || fail "the keyboard controls are not as expected"
ab eval "document.querySelector('.midi-keyboard').scrollIntoView({block: 'center'})" >/dev/null 2>&1
ab screenshot "$OUT/play-keyboard.png" >/dev/null 2>&1
check_errors

ab eval "String(document.querySelectorAll('.my-devices').length)" 2>&1 | grep -qF 0 || fail "My devices shown to an anonymous user"

# A signed-in user (the mock's cookie) sees their recent devices on the Play tab. Headless Chrome has no
# MIDI ports, so a stub of Web MIDI stands in: it starts with one port, OWL-MIDI-2 (only that device can be
# connected), and a second, OWL-MIDI-1, appears later. Every message sent to a port is counted in window.__midi.
# The stub has no sysex replies, so a device is recorded by its port name after a short wait.
step="patch $ABOUT_SEO, Play, my devices"
ab cookies set mock_user 1 >/dev/null 2>&1 || ab eval "document.cookie = 'mock_user=1; path=/'" >/dev/null 2>&1
visit "patch/$(enc "$ABOUT_SEO")"
wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
ab eval "(() => { const sent = { o1: 0, o2: 0 }; const mk = (n, id) => ({ id, name: n, state: 'connected' }); const out = id => { const o = { id, name: 'OWL-MIDI-' + id.slice(1), state: 'connected', send: d => { sent[id]++; if (d && d[0] === 0xF0) window.__midi.sysex++; } }; Object.setPrototypeOf(o, window.MIDIOutput.prototype); return o; }; const access = { inputs: new Map([['p2', mk('OWL-MIDI-2', 'p2')]]), outputs: new Map([['o2', out('o2')]]), onstatechange: null }; window.__midi = { sent, sysex: 0, access, addFirst: () => { access.inputs.set('p1', mk('OWL-MIDI-1', 'p1')); access.outputs.set('o1', out('o1')); if (access.onstatechange) access.onstatechange({}); } }; navigator.requestMIDIAccess = () => Promise.resolve(access); return 1; })()" >/dev/null 2>&1 || fail "could not stub Web MIDI"
ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail "no Play tab"
ab eval "window.MIDIOutput = window.MIDIOutput || class {}; 1" >/dev/null 2>&1
wait_for "document.querySelectorAll('.my-device').length === 2" "the two devices of the user"
wait_for "[...document.querySelectorAll('.my-device')].map(li => li.querySelector('.my-device-name').textContent + ':' + li.querySelector('.my-device-connect').disabled).join('|') === 'OWL-MIDI-1:true|OWL-MIDI-2:false'" "Connect disabled for the device that is not detected only"
expect_no_text '.white-box2' "Target device"
# The heading is a small section title, not the default h3, and the list sits apart from the buttons.
[ "$(ab eval "String(document.querySelectorAll('.my-devices h3').length)" 2>&1)" = '"0"' ] || fail "My devices still has the default h3 heading"
ab eval "(() => { const t = document.querySelector('.my-devices-title'); const b = document.querySelector('.play-buttons').getBoundingClientRect(); const l = document.querySelector('.my-devices').getBoundingClientRect(); return String(parseFloat(getComputedStyle(t).fontSize) <= 16 && l.top - b.bottom >= 20); })()" 2>&1 | grep -qF true || fail "My devices is not styled as a small section apart from the buttons"
ab screenshot "$OUT/play-my-devices.png" >/dev/null 2>&1

# Connect on a device connects that device's port (here OWL-MIDI-2), not the first OWL-* port.
step="patch $ABOUT_SEO, Play, connect the chosen device"
ab click '.my-device:nth-child(2) .my-device-connect' >/dev/null 2>&1 || fail "no Connect button on OWL-MIDI-2"
wait_for "document.querySelector('.my-device:nth-child(2) .my-device-connect').textContent === 'Connected'" "OWL-MIDI-2 to connect"
wait_for "window.__midi.sent.o2 > 0" "requests to the OWL-MIDI-2 port"
[ "$(ab eval "String(window.__midi.sent.o1)" 2>&1)" = '"0"' ] || fail "something was sent to OWL-MIDI-1, which is not connected"
expect_no_text '.white-box2' "Target device"
# A second device connects: the target picker appears, with the new device as the target.
step="patch $ABOUT_SEO, Play, a second device"
ab eval "window.__midi.addFirst(); 1" >/dev/null 2>&1
wait_for "!document.querySelector('.my-device:nth-child(1) .my-device-connect').disabled" "OWL-MIDI-1 to be detected"
# With a device connected, CONNECT has become the MIDI toggle, off until pressed; the next device connects from My devices.
wait_for "!document.querySelector('.connect-device') && document.querySelector('.toggle-midi') && document.querySelector('.toggle-midi').textContent.trim() === 'MIDI'" "CONNECT to turn into MIDI"
[ "$(ab eval "document.querySelector('.toggle-midi').getAttribute('aria-pressed')" 2>&1)" = '"false"' ] || fail "MIDI is on before it is pressed"
ab click '.my-device:nth-child(1) .my-device-connect' >/dev/null 2>&1 || fail "no Connect button on OWL-MIDI-1"
wait_for "document.querySelectorAll('.target-device option').length === 2" "the target device picker with two devices"
wait_for "[...document.querySelectorAll('.my-device-connect')].every(b => b.textContent === 'Connected')" "both devices to show Connected"
wait_for "document.getElementById('target-device-select').selectedOptions[0].textContent === 'OWL-MIDI-1'" "the new device to be the target"
ab screenshot "$OUT/play-multi-devices.png" >/dev/null 2>&1
# The stats poll goes to the target only: choose OWL-MIDI-2 and only its port counts up.
ab select '#target-device-select' p2 >/dev/null 2>&1 || fail "could not choose a target device"
ab eval "window.__midi.mark = { o1: window.__midi.sent.o1, o2: window.__midi.sent.o2 }; 1" >/dev/null 2>&1
wait_for "window.__midi.sent.o2 > window.__midi.mark.o2" "the stats requests to reach the target, OWL-MIDI-2"
[ "$(ab eval "String(window.__midi.sent.o1 === window.__midi.mark.o1)" 2>&1)" = '"true"' ] || fail "the stats requests also went to the device that is not the target"
check_errors
# Load on a device that does not say what it is asks OWL2 or OWL3, and an OWL3 build that does not exist is
# compiled first: the Play tab shows it compiling, polls the status, and uploads the build when it is ready.
step="patch $ABOUT_SEO, Play, platform question and OWL3 build"
ab eval "window.__midi.sysex = 0; 1" >/dev/null 2>&1
ab find role button click --name "Load" >/dev/null 2>&1 || fail "no Load button"
wait_for "document.querySelectorAll('.platform-question').length === 1" "the platform question"
expect_text '.platform-question' "OWL3"
ab screenshot "$OUT/play-platform-question.png" >/dev/null 2>&1
ab click '.platform-owl3' >/dev/null 2>&1 || fail "no OWL3 answer"
wait_for "document.querySelectorAll('.platform-question').length === 0" "the question to go"
wait_for "!!document.querySelector('.build-status.compiling')" "the compiling state"
expect_text '.build-status' "Compiling this patch for OWL3"
ab screenshot "$OUT/play-compiling.png" >/dev/null 2>&1
wait_for "!!document.querySelector('.build-status.ready')" "the OWL3 build to be ready"
wait_for "window.__midi.sysex >= 2" "the build to be sent to the device"
ab eval "fetch('/api/_mock/builds').then(r=>r.json()).then(l=>l.join('\\n'))" > "$OUT/builds.log" 2>&1
grep -q 'status?platform=OWL3' "$OUT/builds.log" || fail "the status endpoint was not polled"
grep -q 'download=1&platform=OWL3' "$OUT/builds.log" || fail "the OWL3 build was not the one uploaded"
check_errors
# The patch page labels the build and shows the author the failed compile with its log.
step="patch $ABOUT_SEO, About, build label and failure"
if [ -n "$ABOUT_SYSEX" ]; then
  ab click "$TAB:nth-child(1)" >/dev/null 2>&1 || fail "no About tab"
  expect_text '.white-box2' "with OwlProgram v24.1"
  expect_text '.white-box2' "The latest OWL2 compile failed"
  expect_text '.white-box2' "The build above is the last good one"
  ab click '.build-failure summary' >/dev/null 2>&1 || fail "no compiler log"
  expect_text '.build-failure-log' "error: expected"
  ab screenshot "$OUT/patch-build-label.png" >/dev/null 2>&1
  ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail "no Play tab"
fi
check_errors
# Recording by port name waits a few seconds; let it finish before the device is forgotten.
sleep 4
step="patch $ABOUT_SEO, Play, forget a device"
ab click '.my-device:nth-child(1) .my-device-forget' >/dev/null 2>&1 || fail "no Forget button"
wait_for "document.querySelectorAll('.my-device').length === 1" "the forgotten device to go"
ab eval "fetch('/api/me/devices',{credentials:'include'}).then(r=>r.json()).then(j=>j.result.map(d=>d.name).join())" 2>&1 | grep -qF 'OWL-MIDI-2' || fail "the device was not deleted on the server"
check_errors
ab cookies clear >/dev/null 2>&1 || ab eval "document.cookie = 'mock_user=; path=/; max-age=0'" >/dev/null 2>&1

step="patch $SYN_WEB_SEO, Play (synthetic)"
visit "patch/$(enc "$SYN_WEB_SEO")" "$SYNBASE"
wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
expect_text '.patch-library' "$SYN_WEB_NAME"
ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail "no Play tab"
wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "an enabled SOUND button"
expect_text '.play-buttons .play-message' "Press SOUND to play"
ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the preview to process audio"
wait_for "document.querySelector('.toggle-sound').getAttribute('aria-pressed') === 'true'" "SOUND to show it is on"
wait_for "document.querySelector('.toggle-sound').textContent.trim() === 'STOP'" "SOUND to read STOP while playing"
# The mini player: next steps No input, Jazz Guitar, Rock Beat, Synth Lead; play starts the input.
for _ in 1 2 3; do ab click '.mini-player-next' >/dev/null 2>&1 || fail "no mini player"; done
wait_for "document.querySelector('.mini-player-track').dataset.value === 'synth-lead'" "the mini player on Synth Lead"
ab click '.mini-player-play' >/dev/null 2>&1 || fail "no mini player play button"
wait_for "(a => a && a.readyState >= 2 && a.currentTime > 0 && !a.error)(document.getElementById('patch-test-audio'))" "the Synth Lead sample to play"
wait_for "window.__owlPatchAudio.stats.blocks > 10 && window.__owlPatchAudio.stats.finite && window.__owlPatchAudio.stats.peak > 0" "finite, non-silent output"
# The patch runs in an AudioWorklet: meter data, a parameter, a button and MIDI cross to it and back.
ab eval "window.__meterSeen = null; window.__owlPatchAudio.onMeter(m => { window.__meterSeen = m; }); window.__owlPatchAudio.update(0, 1); window.__owlPatchAudio.update(80, 1); window.__owlPatchAudio.processMidi(0x90, 60, 100); 1" >/dev/null 2>&1 || fail "could not drive the worklet patch"
wait_for "window.__meterSeen && window.__meterSeen.peak.out[0] > 0.05 && window.__meterSeen.rms.out[0] > 0.01" "meter data from the worklet"
wait_for "window.__owlPatchAudio.getParameter(0) === 1 && (window.__owlPatchAudio.getButtons() & 16) !== 0" "the parameter and button to reach the worklet patch"
# The Play tab's displays: one at a time (VU meter bars, scope, frequency graph), a click steps to
# the next, and the one not shown has no canvas and requests no frames.
step="patch $SYN_WEB_SEO, Play displays (synthetic)"
shown='[...document.querySelectorAll(".play-display canvas")].map(c => c.id).join()'
wait_for "(c => c && Number(c.dataset.draws) > 2 && Number(c.dataset.signal) > 0.01)(document.getElementById('play-meter-canvas'))" "the VU meter bars to draw non-zero data"
[ "$(ab eval "$shown" 2>&1)" = '"play-meter-canvas"' ] || fail "the VU meter is not the only display shown at first"
ab screenshot "$OUT/play-displays-shown.png" >/dev/null 2>&1
for d in scope spectrum; do
  ab click ".play-displays canvas" >/dev/null 2>&1 || fail "could not click through to the $d display"
  wait_for "(c => c && Number(c.dataset.draws) > 2 && Number(c.dataset.signal) > 0.01)(document.getElementById('play-$d-canvas'))" "the $d display to draw non-zero data"
  [ "$(ab eval "$shown" 2>&1)" = "\"play-$d-canvas\"" ] || fail "more than the $d display is shown"
done
ab click ".play-displays canvas" >/dev/null 2>&1
wait_for "document.getElementById('play-meter-canvas') !== null && document.getElementById('play-spectrum-canvas') === null" "the click after the frequency graph to return to the VU meter"
# One minus, to the right of the meter above the selector, collapses and restores the audio player and the meter.
[ "$(ab eval "[...document.querySelector('.play-display-side').children].map(e => e.className).join()" 2>&1)" = '"play-display-minimise,play-display-select play-meter-select selected,play-display-select play-scope-select,play-display-select play-spectrum-select"' ] || fail "the minus is not above the three display icons"
ab click ".play-display-minimise" >/dev/null 2>&1 || fail "no minus beside the meter"
wait_for "!document.querySelector('.mini-player') && !document.querySelector('.play-display canvas')" "the audio player and the meter to collapse"
ab click ".play-display-minimise" >/dev/null 2>&1 || fail "no minus to restore the meter"
wait_for "!!document.querySelector('.mini-player') && !!document.getElementById('play-meter-canvas')" "the audio player and the meter to come back"
# The Play tab, sound on, at desktop and phone width (the keyboard's side controls run its height).
ab set viewport 1280 900 >/dev/null 2>&1
ab screenshot --full "$OUT/play-tab-desktop.png" >/dev/null 2>&1
ab set viewport 375 800 >/dev/null 2>&1
ab screenshot --full "$OUT/play-tab-phone.png" >/dev/null 2>&1
ab set viewport 1280 900 >/dev/null 2>&1
ab eval "navigator.userAgent" 2>/dev/null | sed 's/^/browser: /'
ab click '.toggle-sound' >/dev/null 2>&1 || fail "could not press SOUND to stop the audio"
wait_for "document.querySelector('.toggle-sound').getAttribute('aria-pressed') === 'false' && document.querySelector('.toggle-sound').textContent.trim() === 'SOUND'" "SOUND to show it is off"
check_errors

step="patch $SYN_WEB_SEO, Code (synthetic)"
ab click "$TAB:nth-child(4)" >/dev/null 2>&1 || fail "no Code tab"
wait_for "document.querySelectorAll('#github-files .ace_line').length > 3" "the source in the editor"
expect_text '#github-files .tab-nav' "$SYN_WEB_FILE"
check_errors

step="patch $SYN_MULTI_SEO, Source (#Code in the URL, synthetic)"
visit "patch/$(enc "$SYN_MULTI_SEO")#Code" "$SYNBASE"
wait_for "document.querySelectorAll('#github-files .tab-nav li').length === $(echo "$SYN_MULTI_FILES" | tr '|' '\n' | wc -l)" "a tab per source file"
expect_text '.patch-library' "$SYN_MULTI_NAME"
for f in $(echo "$SYN_MULTI_FILES" | tr '|' ' '); do expect_text '#github-files .tab-nav' "$f"; done
wait_for "document.querySelectorAll('#github-files .ace_line').length > 3" "the first file in the editor"
ab click '#github-files .tab-nav li:nth-child(2)' >/dev/null 2>&1 || fail "no second file tab"
wait_for "document.querySelector('#github-files .tab-nav li:nth-child(2)').classList.contains('active') && document.querySelectorAll('#github-files .ace_line').length > 3" "the second file in the editor"
check_errors

for seo in "$SYN_PD_SEO" "$SYN_GEN_SEO"; do
  step="patch $seo, Source (synthetic)"
  visit "patch/$(enc "$seo")#Code" "$SYNBASE"
  wait_for "document.querySelectorAll('#github-files .tab-content svg').length > 0" "the patch drawing"
  check_errors
done

# Links to the old tab names go to the new tabs, keeping the query string.
for old in Device:Play:2 Emulate:Play:2 Source:Code:4; do
  oldname=${old%%:*}; rest=${old#*:}; newname=${rest%%:*}; nth=${rest#*:}
  step="patch $SYN_WEB_SEO, #$oldname redirects to #$newname"
  visit "patch/$(enc "$SYN_WEB_SEO")?ref=old#$oldname" "$SYNBASE"
  wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
  wait_for "document.querySelector('$TAB:nth-child($nth)').classList.contains('active')" "the $newname tab to be active"
  wait_for "location.hash === '#$newname' && location.search === '?ref=old'" "the URL to become ?ref=old#$newname"
  check_errors
done

# --- the Pd editor route (docs/pd-editor.md) ----------------------
# A Pd patch whose files the API stores (/api/patch/<id>/files/<name>, with an ETag), over the synthetic set:
# its Source tab opens the stored file in the Pd editor (D33 (1)), read-only for a signed-out user, laid out
# as the C++ view (D34 (2)): the button row above the file tabs, the editor in the tab content, without the
# editor's canvas tabs (D34 (5)) or a link to the full page (D34 (4)); the About tab has no "Open in editor";
# /patch/<seoName>/editor mounts the editor on the file, read-only too, with its
# canvas tabs (short titles, D34 (1)), with no page or console errors.
step="patch $SYN_EDITOR_SEO, Source of a stored file in the editor (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")#Code" "$SYNBASE"
wait_for "document.querySelectorAll('#github-files .tab-content .pde-editor .pde-boxes .pde-box').length > 0" "the editor's boxes in the Source tab"
expect_text '#github-files .tab-nav' "$SYN_EDITOR_FILE"
expect_text '#git-code > .pd-editor-toolbar-slot .pd-editor-toolbar' "Read only"
[ "$(ab eval "[...document.querySelectorAll('#git-code .pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" 2>&1)" = "\"Run\"" ] \
  || fail "the signed-out Source tab editor shows a Save or Compile button, or no Run button (docs/pd-editor.md)"
[ "$(ab eval "!!(document.querySelector('#git-code > .pd-editor-toolbar-slot').compareDocumentPosition(document.querySelector('#github-files > .tab-nav')) & Node.DOCUMENT_POSITION_FOLLOWING)" 2>&1)" = "true" ] \
  || fail "the Source tab's editor row is not above the file tabs"
[ "$(ab eval "document.querySelectorAll('#github-files .pd-editor-toolbar, #github-files .pde-tablist').length" 2>&1)" = "0" ] \
  || fail "the Source tab shows the editor's row or canvas tabs under the file tabs"
expect_text '#github-files .pde-crumbs' "${SYN_EDITOR_FILE%.pd}"
[ "$(ab eval "document.querySelectorAll('#github-files .tab-content svg:not(.pde-editor svg)').length" 2>&1)" = "0" ] \
  || fail "the Source tab still shows the pd-fileutils drawing for a stored Pd file"
[ "$(ab eval "document.querySelectorAll('#git-code a[href$=\"/editor\"]').length" 2>&1)" = "0" ] \
  || fail "the Source tab still links to the full-page editor"
ab screenshot "$OUT/source-tab-editor.png" >/dev/null 2>&1
check_errors

step="patch $SYN_EDITOR_SEO, no Open in editor on the About tab (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")" "$SYNBASE"
wait_for "document.querySelectorAll('.white-box2').length > 0" "the patch page"
[ "$(ab eval "document.querySelectorAll('.open-in-editor').length" 2>&1)" = "0" ] \
  || fail "the About tab still shows Open in editor"
check_errors

step="editor route $SYN_EDITOR_SEO (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")/editor" "$SYNBASE"
wait_for "document.querySelectorAll('.pd-editor-page .pde-editor .pde-boxes .pde-box').length > 0" "the editor's boxes"
expect_text '.pd-editor-page h5' "$SYN_EDITOR_NAME"
expect_text '.pd-editor-page .pde-tablist' "${SYN_EDITOR_FILE%.pd}"
[ "$(ab eval "document.querySelector('.pd-editor-page .pde-tablist [role=tab]').getAttribute('title')" 2>&1)" = "\"$SYN_EDITOR_FILE\"" ] \
  || fail "the route page's canvas tab has not the file name as its tooltip"
expect_text '.pd-editor-toolbar' "Read only"
[ "$(ab eval "[...document.querySelectorAll('.pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" 2>&1)" = "\"Run\"" ] \
  || fail "the signed-out editor shows a Save or Compile button, or no Run button (docs/pd-editor.md)"
expect_text '.pd-editor-page' "Back to the patch page"
ab screenshot "$OUT/pd-editor.png" >/dev/null 2>&1
check_errors

step="patch not found"
visit "patch/no-such-patch-fixture"
ab wait --url "**/patch-not-found" >/dev/null 2>&1 || fail "an unknown patch did not go to patch-not-found"
# fetchPatchDetails logs the API's 404 before it redirects.
check_errors '^\[error\] bad status: 404$'

# --- the device page ---------------------------------------------------------------------
step="device"
visit "device"
wait_for "document.querySelectorAll('#two-thirds .tab-nav li').length === 2" "the Patches and Resources tabs"
expect_text '.content-container' "Device Status"
expect_text '.content-container' "Connect to device"
expect_text '#two-thirds .tab-nav' "Resources"
ab click '#two-thirds .tab-nav li:nth-child(2)' >/dev/null 2>&1 || fail "no Resources tab"
ab click '#two-thirds .tab-nav li:nth-child(1)' >/dev/null 2>&1 || fail "no Patches tab"
check_errors

# --- the Rack page -----------------------------------------------------------------------
# The rack (the rack component, spa/src/rack) with the library catalogue, against the
# synthetic set: its two real web builds (Synthetic Rack Gain and Synthetic Rack Button, written by
# test/fixtures/synthetic/make-builds.sh) found by the search, added and played through the rack's worklet
# (player -> Gain -> Button -> speaker): finite, not silent. The audio is measured by the preview check's
# hook (test/preview/audio-hook.js), put in before Play. The browser run on a real stack, with a device
# per module and the link, is test/rack-browser.sh.
step="rack (synthetic)"
visit "rack" "$SYNBASE"
wait_for "!!window.owlRack && owlRack.slots().map(s => s.kind).join() === 'player,speaker'" "the rack (player, speaker)"
# the instructions start collapsed and open on request
expect_no_text '#rack-page' "Several OWL devices in a row"
ab click '.rack-intro-toggle' >/dev/null 2>&1 || fail "no Show instructions button"
wait_for "!document.querySelector('#rack-intro').hidden" "the instructions open"
expect_text '#rack-page' "Search the library"
ab click '.rack-intro-toggle' >/dev/null 2>&1
wait_for "document.querySelector('#rack-intro').hidden" "the instructions collapsed again"
ab fill '.rack-search input' 'Synthetic Rack' >/dev/null 2>&1 || fail "no search box"
wait_for "document.querySelectorAll('ul.rack-results li').length === 2" "the two Synthetic Rack patches in the search"
# Both Adds are pressed in one go: once the rack has a device the search box is hidden.
ab eval "['Synthetic_Rack_Gain', 'Synthetic_Rack_Button'].forEach(n => document.querySelector('ul.rack-results li[data-seo-name=' + n + '] button').click())" >/dev/null 2>&1 || fail "no Add for the Synthetic Rack patches"
wait_for "owlRack.slots().filter(s => s.patch).length === 2" "both Synthetic Rack patches in the rack"
wait_for "!document.querySelector('.rack-search')" "the search box hidden once the rack has devices"
wait_for "[...document.querySelectorAll('.rack-patch h2 a')].map(a => a.getAttribute('href')).join() === '/patch/Synthetic_Rack_Gain,/patch/Synthetic_Rack_Button'" "a section with a link to its patch page for each patch"
wait_for "owlRack.slots().filter(s => s.device).every(s => s.device === 'Modular')" "both patches on an OWL Modular"
wait_for "owlRack.slots().map(s => s.patch || s.kind).join() === 'player,Synthetic_Rack_Gain,Synthetic_Rack_Button,speaker'" "the row player, Gain, Button, speaker"
ab eval "$(cat "$ROOT/test/preview/audio-hook.js")" >/dev/null 2>&1 || fail "could not put in the audio hook"
ab click '.rack-host [data-part="play"]' >/dev/null 2>&1 || fail "no Play"
wait_for "window.__previewAudio && window.__previewAudio.taps > 0 && window.__previewAudio.blocks > 10 && window.__previewAudio.finite && window.__previewAudio.peak > 1e-3" "finite, non-silent audio from the rack"
expect_text '.rack-host [data-part="status"]' "loaded"
ab screenshot "$OUT/rack-page.png" >/dev/null 2>&1
check_errors

# The patch page's Add to rack, on the About tab: it opens the rack with that patch in it.
step="Add to rack from the patch page (synthetic)"
visit "patch/Synthetic_Rack_Gain#About" "$SYNBASE"
wait_for "!!document.querySelector('button.add-to-rack-button') && !document.querySelector('button.add-to-rack-button').disabled" "an enabled Add to rack on the About tab"
ab screenshot "$OUT/patch-add-to-rack.png" >/dev/null 2>&1
ab click 'button.add-to-rack-button' >/dev/null 2>&1 || fail "no Add to rack"
wait_for "!!window.owlRack && owlRack.slots().map(s => s.patch || s.kind).join() === 'player,Synthetic_Rack_Gain,Synthetic_Rack_Button,Synthetic_Rack_Gain,speaker'" "the kept rack with Synthetic Rack Gain appended by Add to rack"
ab screenshot "$OUT/rack-add-to-rack.png" >/dev/null 2>&1
check_errors

# --- the login chooser --------------------------------------------------------------------
# My Patches sends a logged-out user to /login, which is an OIDC provider chooser (no WordPress
# wp-login redirect). Its links start the API's login flow, one per provider.
step="login chooser"
visit "login"
# The WordPress link is always shown; the Google link is hidden until the Google provider is
# configured on the server, so it is not asserted here.
wait_for "document.querySelectorAll('.content-container a').length >= 1" "the chooser links"
hrefs=$(ab eval "[...document.querySelectorAll('.content-container a')].map(a => a.getAttribute('href')).join('\n')" 2>&1)
printf '%s' "$hrefs" | grep -q '/api/login?provider=wordpress&returnTo=' || fail "no WordPress login link (got: $hrefs)"
printf '%s' "$hrefs" | grep -q 'wp-login' && fail "a WordPress wp-login link remains"
check_errors

step="my patches sends a logged-out user to login"
visit "patches/latest"
wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "the list"
myp=$(ab get attr '#secondary-nav-bar a[href$="login"]' href 2>&1)
printf '%s' "$myp" | grep -q 'login' || fail "My Patches does not link to login (got: $myp)"
check_errors

# --- the header at phone width -------------------------------------------------------------
# The theme's off-canvas menu and search overlay need its JavaScript, which is not reproduced:
# the menu and search buttons are plain links to the main site .
step="header at phone width"
ab set viewport 390 844 >/dev/null 2>&1
visit "patches/latest"
wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "the list at phone width"
for b in '.offcanvas-menu-button.hide-for-large a|https://www.rebeltech.org/' \
         '.offcanvas-menu-button.search-button a|https://www.rebeltech.org/?post_type=product'; do
  sel=${b%%|*}; href=${b#*|}
  ab is visible "$sel i" 2>/dev/null | grep -q true || fail "$sel is not visible"
  got=$(ab get attr "$sel" href 2>&1)
  [ "$got" = "$href" ] || fail "$sel links to '$got', expected '$href'"
done
check_errors
ab set viewport 1280 900 >/dev/null 2>&1

# --- the Vite dev server, against the main mock ------------------------------------------
step="vite dev"
node test/fixtures/serve.js "$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')" auto \
  > "$OUT/mock.log" 2>&1 &
pids="$pids $!"
i=0
while ! grep -q listening "$OUT/mock.log" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
MOCK_URL=$(sed -n 's/.*listening on \(http[^ ]*\).*/\1/p' "$OUT/mock.log")
DEV_PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
(cd spa && OWL_API_TARGET="$MOCK_URL" exec npx vite --port "$DEV_PORT" --strictPort) > "$OUT/vite-dev.log" 2>&1 &
pids="$pids $!"
i=0
while ! grep -q "Local:" "$OUT/vite-dev.log" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.2; i=$((i + 1)); done
if [ -z "$MOCK_URL" ] || ! grep -q "Local:" "$OUT/vite-dev.log"; then
  fail "the mock or the dev server did not start (see $OUT/mock.log, $OUT/vite-dev.log)"
else
  # Pre-warm the dev server before the timed browser wait. The rolldown dependency pre-scan
  # aborts on the JSX in spa/src/index.js (the owl-jsx-in-js plugin transforms it only at
  # request time), so Vite optimizes dependencies on demand: the first load of the entry
  # module pulls in /node_modules/.vite/deps/*.js, and when that optimize finishes Vite
  # sends the client a full-page reload. On a busy host this can exceed the 20 s browser
  # wait and the first page load misses the window. Here we fetch the entry module the way
  # the browser does, then fetch every optimized-dependency URL it imports; those requests
  # are held until the optimize settles, so when the browser opens and starts its 20 s tile
  # wait the dependencies are already built and no reload is pending.
  if node -e '
    const base = process.argv[1];
    const deadlineMs = 120000, start = Date.now();
    const elapsed = () => ((Date.now() - start) / 1000).toFixed(1);
    (async () => {
      let attempt = 0;
      for (;;) {
        attempt++;
        try {
          await (await fetch(base + "/")).text();
          const entry = await fetch(base + "/src/index.js");
          const code = await entry.text();
          // The served entry rewrites bare imports to /node_modules/.vite/deps/*.js?v=<hash>.
          const deps = [...new Set([...code.matchAll(/["(](\/node_modules\/\.vite\/deps\/[^"\s)]+)/g)].map(m => m[1]))];
          const results = await Promise.all(deps.map(d => fetch(base + d).then(r => r.status)));
          const bad = results.filter(s => s !== 200).length;
          if (entry.status === 200 && deps.length > 0 && bad === 0) {
            console.error(`dev server warm after ${elapsed()}s: ${deps.length} optimized deps served (${attempt} attempt(s))`);
            process.exit(0);
          }
          console.error(`attempt ${attempt}: entry ${entry.status}, ${deps.length} deps, ${bad} not ready`);
        } catch (e) {
          console.error(`attempt ${attempt}: ${e.code || e.message}`);
        }
        if (Date.now() - start > deadlineMs) {
          console.error(`dev server not warm after ${deadlineMs / 1000}s`);
          process.exit(1);
        }
        await new Promise(r => setTimeout(r, 1000));
      }
    })();
  ' "http://127.0.0.1:$DEV_PORT" >> "$OUT/vite-dev.log" 2>&1; then
    tail -n 1 "$OUT/vite-dev.log"
  else
    fail "the dev server did not warm up within 120 s (see $OUT/vite-dev.log)"
  fi
  ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
  ab open "http://127.0.0.1:$DEV_PORT/patches/latest" >/dev/null 2>&1 || fail "could not open the dev server"
  wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "$PUBLIC_COUNT patch tiles from the dev server"
  ab open "http://127.0.0.1:$DEV_PORT/patch/$(enc "$ABOUT_SEO")" >/dev/null 2>&1
  wait_for "document.querySelectorAll('$TAB').length === 4" "the patch page from the dev server"
  check_errors
fi

if [ $status -eq 0 ]; then echo "spa smoke ok"; else echo "spa smoke FAILED (screenshots in $OUT)"; fi
exit $status
