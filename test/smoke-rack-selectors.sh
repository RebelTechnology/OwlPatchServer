#!/bin/sh
# Browser check of the Rack headers' pickers (the patch, the Player's source, the keyboard's velocity, the sequencer's
# pattern): no native select in the headers; each is a title that opens its menu with a click, closes it with a second
# click, and chooses with a click on a choice; the keyboard opens it (ArrowDown), moves (ArrowDown), chooses (Enter),
# and closes it (Escape) with the focus back on the title. Screenshots in test/out/rack-selectors.
#
#   test/smoke-rack-selectors.sh      (builds spa/dist if missing)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/rack-selectors"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

SESSION="${OPL_SESSION:-local}-rack-selectors"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT
ab() { agent-browser --session "$SESSION" "$@"; }

status=0
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM
fail() { echo "FAIL: $*"; status=1; ab screenshot "$OUT/fail.png" >/dev/null 2>&1; }
wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }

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

ab set viewport 1400 1000 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "about:blank" >/dev/null 2>&1
ab open "$BASE/rack#v=2&rack=Genius&keys=0:100&seq=arp:120:16:1" >/dev/null 2>&1 || fail "could not open the Rack page"
wait_for "!!window.owlRack && window.owlRack.internal.row.length >= 4 && document.querySelectorAll('.rack-head .selector').length === 4" "the rack with its four pickers"

n=$(ab eval "document.querySelectorAll('.rack-head select').length" 2>&1)
[ "$n" = 0 ] || fail "native selects in the rack headers: $n"
for act in patch source velocity pattern; do
  [ "$(ab eval "!!document.querySelector('.rack-head .head-row-2 .selector[data-act=\"$act\"] .selector-title')" 2>&1)" = true ] || fail "no $act picker in a header"
done

# the mouse: the pattern's title opens its menu, a second click closes it, a click on a choice chooses it
T='.rack-col[data-kind="sequencer"] .selector-title'
M='.rack-col[data-kind="sequencer"] .selector-menu'
ab click "$T" >/dev/null 2>&1 || fail "could not click the pattern's title"
wait_for "!document.querySelector('$M').hidden" "the pattern menu to open"
ab screenshot "$OUT/rack-pattern-menu.png" >/dev/null 2>&1
ab click "$T" >/dev/null 2>&1
wait_for "document.querySelector('$M').hidden" "a second click on the title to close the menu"
ab click "$T" >/dev/null 2>&1
ab click "$M .selector-option[data-value=\"gates\"]" >/dev/null 2>&1 || fail "could not click Clave"
wait_for "window.owlRack.internal.row.find((s) => s.kind === 'sequencer').loop === 'gates' && document.querySelector('$M').hidden" "Clave to be the pattern"
[ "$(ab eval "document.querySelector('$T').textContent.startsWith('Clave')" 2>&1)" = true ] || fail "the title does not show Clave"

# a press elsewhere closes it
ab click "$T" >/dev/null 2>&1
wait_for "!document.querySelector('$M').hidden" "the pattern menu to open again"
ab click '.rack-svg' >/dev/null 2>&1 || ab click 'body' >/dev/null 2>&1
wait_for "document.querySelector('$M').hidden" "a press outside to close the menu"

# the keyboard: the velocity picker
T='.rack-col[data-kind="keyboard"] .selector-title'
M='.rack-col[data-kind="keyboard"] .selector-menu'
ab focus "$T" >/dev/null 2>&1 || fail "could not focus the velocity's title"
ab press ArrowDown >/dev/null 2>&1
wait_for "!document.querySelector('$M').hidden && document.activeElement && document.activeElement.dataset.value === '100'" "ArrowDown to open the velocity menu on 100"
ab press ArrowDown >/dev/null 2>&1
ab press Enter >/dev/null 2>&1
wait_for "window.owlRack.internal.row.find((s) => s.kind === 'keyboard').velocity > 100 && document.activeElement === document.querySelector('$T')" "Enter to choose the next velocity"
ab press ArrowDown >/dev/null 2>&1
ab press Escape >/dev/null 2>&1
wait_for "document.querySelector('$M').hidden && document.activeElement === document.querySelector('$T')" "Escape to close the menu"

# the Player's source and the device's patch open too
for kind in player device; do
  ab click ".rack-col[data-kind=\"$kind\"] .selector-title" >/dev/null 2>&1 || fail "could not click the $kind picker"
  wait_for "!document.querySelector('.rack-col[data-kind=\"$kind\"] .selector-menu').hidden" "the $kind picker's menu"
  ab press Escape >/dev/null 2>&1
done
ab screenshot "$OUT/rack-page.png" >/dev/null 2>&1
check=$(ab errors 2>&1); [ -n "$check" ] && fail "page errors: $check"
[ $status -eq 0 ] && echo "PASS: the rack headers' pickers open, choose and close with the mouse and the keyboard (screenshots in test/out/rack-selectors)"
exit $status
