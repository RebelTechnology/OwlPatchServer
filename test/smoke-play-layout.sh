#!/bin/sh
# Browser check of the Play tab's meter row: the meter display has the same height as the audio input widget beside
# it, in every meter mode (VU meter, scope, frequency), with sound on, at a desktop width and at a phone width (where
# the row may wrap, and then both stand alone on their lines at the same height as well).
# The RACK button stands between RECORD and SHARE, as tall and as wide as them (at desktop width, one row, one top).
# Screenshots go to test/out/play-layout.
#
#   test/smoke-play-layout.sh      (builds spa/dist if missing)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/play-layout"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${OPL_SESSION:-local}-layout"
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

MEASURE="(() => {
  const h = s => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : null; };
  const r = s => { const e = document.querySelector(s); return e ? getComputedStyle(e).borderTopLeftRadius : null; };
  return JSON.stringify({ player: h('.audio-input-selector .mini-player'), display: h('.play-meter-row .play-display'),
    panel: h('.play-meter-row .play-display canvas'), playerRadius: r('.audio-input-selector .mini-player'), panelRadius: r('.play-meter-row .play-display canvas') });
})()"

measure() { ab eval "$MEASURE" 2>&1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s.trim());if(typeof v==="string")v=JSON.parse(v);console.log(JSON.stringify(v))})'; }

buttons() {
  ab eval "JSON.stringify([...document.querySelectorAll('.play-buttons button')].map(b => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) }; }))" 2>&1 \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s.trim());if(typeof v==="string")v=JSON.parse(v);console.log(JSON.stringify(v))})'
}

# the colours of the peaking output bar at the given fractions of the scale
colours() {
  ab eval "JSON.stringify(window.__meterProbe.colours($1))" 2>&1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s.trim());if(typeof v==="string")v=JSON.parse(v);console.log(v.join(","))})'
}

for width in 1280 390; do
  ab set viewport $width 1500 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
  ab open "about:blank" >/dev/null 2>&1
  ab open "$BASE/patch/Synthetic_Gain#Play" >/dev/null 2>&1 || fail "could not open the Play tab"
  # on load, before SOUND: the meter and its icons are there, at the audio input's height
  step="on load $width"
  wait_for "!!document.querySelector('.play-meter-row .play-display canvas')" "the meter on a freshly loaded Play tab"
  m=$(measure)
  echo "$step: $m"
  node -e '
    const m = JSON.parse(process.argv[1]);
    if (!m.player || !m.display) { console.log("missing player or display"); process.exit(1); }
    if (Math.abs(m.player - m.display) > 1) { console.log("player " + m.player + " px, display " + m.display + " px"); process.exit(1); }
    if (m.panel === null || Math.abs(m.player - m.panel) > 1) { console.log("player " + m.player + " px, meter panel " + m.panel + " px"); process.exit(1); }
    if (m.playerRadius === "0px" || m.panelRadius !== m.playerRadius) { console.log("corner radius: player " + m.playerRadius + ", meter panel " + m.panelRadius); process.exit(1); }
  ' "$m" || fail "on load the meter and the audio input differ in height"
  vis=$(ab eval "JSON.stringify([...document.querySelectorAll('.play-display canvas, .play-display-side button')].map(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }))" 2>&1)
  case "$vis" in *false*|"") fail "the meter or an icon is not visible on load: $vis";; esac
  [ "$(ab eval "document.querySelectorAll('.play-display-side button').length" 2>&1)" = 4 ] || fail "the minimise and selector icons are missing on load"
  [ $width -eq 1280 ] && ab screenshot "$OUT/Play-on-load.png" >/dev/null 2>&1
  step=""
  wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "SOUND"
  ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
  wait_for "window.__owlPatchAudio && window.__owlPatchAudio.stats.blocks > 3" "the patch to process audio"
  if [ $width -eq 1280 ]; then
    step="buttons $width"
    b=$(buttons)
    echo "$step: $b"
    node -e '
      const b = JSON.parse(process.argv[1]);
      const names = b.map(x => x.t).filter(t => ["RECORD", "RACK", "SHARE"].includes(t));
      if (names.join() !== "RECORD,RACK,SHARE") { console.log("order " + names.join() + " (want RECORD,RACK,SHARE)"); process.exit(1); }
      const row = b.filter(x => ["SOUND", "STOP", "CONNECT", "MIDI", "RECORD", "RACK", "SHARE"].includes(x.t));
      const bad = row.filter(x => Math.abs(x.top - row[0].top) > 1 || x.h !== row[0].h || x.w < 110);
      if (bad.length) { console.log("misaligned: " + JSON.stringify(bad)); process.exit(1); }
    ' "$b" || fail "the button row is not aligned"
  fi
  # Switching to the About tab and back, any number of times, leaves the meter working
  step="tabs $width"
  tab() { ab eval "[...document.querySelectorAll('.patch-library > ul.tab-nav > li')].find(li => li.textContent.trim() === '$1').click()" >/dev/null 2>&1 || fail "could not click the $1 tab"; }
  for _ in 1 2 3; do ab eval "document.querySelector('.mini-player-next').click()" >/dev/null 2>&1; done
  wait_for "document.querySelector('.mini-player-track').dataset.value === 'synth-lead'" "the audio input on Synth Lead"
  for round in 1 2 3 4; do
    tab About
    wait_for "!document.querySelector('.play-display canvas')" "the Play tab to close"
    tab Play
    wait_for "!!document.querySelector('.play-display canvas')" "the meter after returning to the Play tab"
    # leaving the Play tab stops the sound; SOUND starts it again
    wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "SOUND after returning to the Play tab"
    ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND after returning"
    wait_for "Number(document.querySelector('.play-display canvas').dataset.draws) > 5" "the meter to draw after returning to the Play tab (round $round)"
    # the audio input plays into the patch again, and the meter shows it
    ab eval "window.__inputSeen = 0; window.__owlPatchAudio.onMeter(m => { window.__inputSeen = Math.max(window.__inputSeen, ...m.peak.in); }); 1" >/dev/null 2>&1
    ab eval "document.querySelector('.mini-player-play').click()" >/dev/null 2>&1 || fail "could not press play on the audio input"
    wait_for "window.__inputSeen > 0.001" "the meter to show the audio input after returning to the Play tab (round $round)"
    ab eval "document.querySelector('.mini-player-stop').click()" >/dev/null 2>&1
    echo "$step: round $round, draws $(ab eval "document.querySelector('.play-display canvas').dataset.draws" 2>&1)"
  done
  [ $width -eq 1280 ] && ab screenshot "$OUT/Play-after-tabs.png" >/dev/null 2>&1
  step=""
  for mode in VU Scope Frequency; do
    step="$mode $width"
    case $mode in
      VU) sel=play-meter-select ;;
      Scope) sel=play-scope-select ;;
      Frequency) sel=play-spectrum-select ;;
    esac
    ab eval "document.querySelector('.$sel').click()" >/dev/null 2>&1
    wait_for "!!document.querySelector('.play-display canvas') && !!document.querySelector('.$sel.selected')" "the $mode display"
    m=$(measure)
    ab screenshot "$OUT/$mode-$width.png" >/dev/null 2>&1
    if [ "$mode" = VU ]; then
      step="peaking bar $width"
      ab eval "$(cat test/meter-probe.js)" >/dev/null 2>&1
      ab eval "window.__meterProbe.peak()" >/dev/null 2>&1
      ab eval "window.__meterProbe.show()" >/dev/null 2>&1
      sleep 1
      c=$(colours "[0.3, 0.8, 0.93, 0.975]")
      echo "$step: $c"
      [ "$c" = "green,green,yellow,red" ] || fail "a peaking bar is not green up to the threshold and yellow or red only above it: $c"
      [ $width -eq 1280 ] && ab screenshot "$OUT/Play-peaking.png" >/dev/null 2>&1
      step="$mode $width"
    fi
    echo "$step: $m"
    node -e '
      const m = JSON.parse(process.argv[1]);
      if (!m.player || !m.display) { console.log("missing player or display"); process.exit(1); }
      if (Math.abs(m.player - m.display) > 1) { console.log("player " + m.player + " px, display " + m.display + " px"); process.exit(1); }
    if (m.panel === null || Math.abs(m.player - m.panel) > 1) { console.log("player " + m.player + " px, meter panel " + m.panel + " px"); process.exit(1); }
    if (m.playerRadius === "0px" || m.panelRadius !== m.playerRadius) { console.log("corner radius: player " + m.playerRadius + ", meter panel " + m.panelRadius); process.exit(1); }
    ' "$m" || fail "the meter and the audio input differ in height"
  done
done

[ $status -eq 0 ] && echo "PASS: the meter is as tall as the audio input in every mode (screenshots in test/out/play-layout)"
exit $status
