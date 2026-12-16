#!/bin/sh
# Browser smoke of the composition editor against the fixture mock: add fx from the library, see a chain whose
# channels do not meet refused, reorder, patch hardware controls to parameters by cables between jacks (dragged,
# changed and removed; the frame fits narrow and wide windows and follows a resize) and in the form, with a scale and
# offset, save, and reopen: the saved descriptor is read back from the API and checked with the descriptor
# validator, and the reopened page shows the same chain and assignments.
#
#   test/smoke-composition.sh      (builds the SPA with COMPOSITION_ENABLED=1 into spa/build/composition-dist if missing; screenshots in test/out/composition)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/composition"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log "$OUT"/*.json

SESSION="${OPL_SESSION:-local}-composition"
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

# is <js expression> <what>: the expression must be true
is() {
  [ "$(ab eval "String($1)" 2>&1)" = '"true"' ] || fail "$2"
}

# value <js expression>: its string value
value() {
  ab eval "String($1)" 2>&1 | sed 's/^"//; s/"$//'
}

visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "$BASE/$1" >/dev/null 2>&1 || fail "could not open $1"
}

# The editor is only in a build with COMPOSITION_ENABLED set; the default build (spa/dist) leaves it out.
DIST=spa/build/composition-dist
if [ ! -s "$DIST/index.html" ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } \
    && COMPOSITION_ENABLED=1 SPA_OUT_DIR=build/composition-dist npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi

node test/spa-server.js --dist "$DIST" --fixtures synthetic --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 1; }
BASE="http://127.0.0.1:$(cat "$OUT/spa.port")"
echo "SPA on $BASE"

ab set viewport 1280 1000 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }

# center <selector>: "x y", the middle of the element on the page (for the mouse)
center() {
  value "(() => { const r = document.querySelector('$1').getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()"
}

# scroll_graph: the graph at the top of the window, so that its jacks are where the mouse can reach them
scroll_graph() {
  ab eval "document.querySelector('#composition-graph').scrollIntoView({ block: 'start' })" >/dev/null 2>&1
}

# drag_off <from selector>: drags a cable's end from a jack to a place on the graph that is no jack
drag_off() {
  scroll_graph
  drag_xy "$(center "$1")" "$(value "(() => { const r = document.querySelector('#composition-graph').getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + 100); })()")"
}

# drag_to <from selector> <to selector>: drags a cable by the mouse from one jack to another
drag_to() {
  scroll_graph
  set -- "$(center "$1")" "$(center "$2")"
  drag_xy "$1" "$2"
}

# drag_xy "x y" "x y": the mouse down at the first point, over the way, up at the second
drag_xy() {
  ab mouse move $1 >/dev/null 2>&1
  ab mouse down >/dev/null 2>&1
  ab mouse move $2 >/dev/null 2>&1
  ab mouse move $2 >/dev/null 2>&1
  ab mouse up >/dev/null 2>&1
}

# fits <what>: no horizontal overflow of the page, and the frame is as wide as the graph's box
fits() {
  is "document.documentElement.scrollWidth <= window.innerWidth" "$1: the page scrolls sideways"
  is "(() => { const g = document.querySelector('#composition-graph').getBoundingClientRect(), f = document.querySelector('.composition-frame').getBoundingClientRect(), b = document.querySelector('.composition-graph-box'); return g.right <= window.innerWidth && f.right <= g.right && f.left >= g.left && b.scrollWidth <= b.clientWidth && Math.abs(g.width - document.querySelector('.composition-fit').clientWidth) < 1; })()" "$1: the frame does not fit the window"
  is "document.querySelectorAll('.composition-cable').length === 3 && document.querySelectorAll('.composition-box').length === 2" "$1: the graph lost its cables or boxes"
}

# add_fx <search term> <seoName>: searches the library and adds the patch to the chain
add_fx() {
  ab fill '#composition-search' "$1" >/dev/null 2>&1 || fail "no search box"
  wait_for "!!document.querySelector('.composition-add[data-seo=\"$2\"]')" "$2 in the results"
  ab click ".composition-add[data-seo=\"$2\"]" >/dev/null 2>&1 || fail "could not add $2"
}

# --- anonymous: the editor works, saving is off ----------------------------------------------
step="anonymous"
visit "compose"
wait_for "!!document.querySelector('#composition-graph')" "the editor"
is "document.querySelector('#composition-save').disabled" "Save is on for an anonymous user"
is "!!document.querySelector('#composition-signin')" "no sign-in note for an anonymous user"
is "!document.querySelector('#composition-saved')" "the saved list is shown to an anonymous user"
check_errors

# --- build a chain ---------------------------------------------------------------------------
step="build the chain"
ab eval "document.cookie = 'mock_user=1; path=/'" >/dev/null 2>&1
visit "compose"
wait_for "!!document.querySelector('#composition-graph') && !document.querySelector('#composition-signin')" "the signed-in editor"
add_fx "Synthetic Gain" "Synthetic_Gain"
wait_for "document.querySelectorAll('#composition-chain li').length === 1" "the first fx in the chain"
add_fx "Rack Gain" "Synthetic_Rack_Gain"
wait_for "document.querySelectorAll('#composition-chain li').length === 2" "the second fx in the chain"
is "[...document.querySelectorAll('#composition-chain li')].map(li => li.dataset.box).join() === 'Synthetic_Gain,Synthetic_Rack_Gain'" "the chain is not in the order the fx were added"
is "document.querySelectorAll('.composition-box').length === 2 && document.querySelectorAll('.composition-param').length === 3" "the graph does not show 2 boxes with 3 parameter ports"
is "document.querySelectorAll('.composition-audio').length === 6" "the graph does not show 2 audio channels through 3 joints"
is "document.querySelector('#composition-save').disabled" "Save is on without a name"

step="channels that do not meet"
add_fx "Tremolo" "Synthetic_Faust_Tremolo"
wait_for "document.querySelectorAll('#composition-chain li').length === 3" "the mono fx in the chain"
wait_for "!!document.querySelector('#composition-problems')" "the channel problem"
is "/does not match/.test(document.querySelector('#composition-problems').textContent)" "the problem does not say the channels do not match"
is "document.querySelector('#composition-save').disabled" "Save is on for a chain whose channels do not meet"
ab screenshot "$OUT/composition-mismatch.png" >/dev/null 2>&1
ab click 'button[aria-label="Remove Synthetic_Faust_Tremolo"]' >/dev/null 2>&1 || fail "no Remove button"
wait_for "document.querySelectorAll('#composition-chain li').length === 2" "the mono fx to go"
is "!document.querySelector('#composition-problems') || !/does not match/.test(document.querySelector('#composition-problems').textContent)" "the channel problem stays after the fx is removed"
check_errors

step="order"
ab click 'button[aria-label="Move Synthetic_Rack_Gain earlier"]' >/dev/null 2>&1 || fail "no Move earlier button"
wait_for "document.querySelector('#composition-chain li').dataset.box === 'Synthetic_Rack_Gain'" "the box to move"
ab click 'button[aria-label="Move Synthetic_Rack_Gain later"]' >/dev/null 2>&1 || fail "no Move later button"
wait_for "document.querySelector('#composition-chain li').dataset.box === 'Synthetic_Gain'" "the box to move back"
is "document.querySelector('button[aria-label=\"Move Synthetic_Gain earlier\"]').disabled" "the first box can move earlier"
ab click 'button[aria-label="Move Synthetic_Gain later"]' >/dev/null 2>&1 || fail "no Move later button"
wait_for "document.querySelector('#composition-chain li').dataset.box === 'Synthetic_Rack_Gain'" "the box to move"
ab click 'button[aria-label="Move Synthetic_Gain earlier"]' >/dev/null 2>&1 || fail "no Move earlier button"
wait_for "document.querySelector('#composition-chain li').dataset.box === 'Synthetic_Gain'" "the box to move back"

# --- assign controls -------------------------------------------------------------------------
step="assign on the graph"
ab click '.composition-control[data-control="A"]' >/dev/null 2>&1 || fail "no control A"
ab click '.composition-param[data-box="Synthetic_Gain"][data-param="Gain"]' >/dev/null 2>&1 || fail "no Gain port"
ab click '.composition-param[data-box="Synthetic_Rack_Gain"][data-param="Gain"]' >/dev/null 2>&1 || fail "no Rack Gain port"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"A\"] .composition-target').length === 2" "control A to drive two parameters"
is "document.querySelectorAll('.composition-param.driven').length === 2 && document.querySelectorAll('.composition-cable[data-control=\"A\"]').length === 2" "the graph does not show control A on two parameters"
is "document.querySelectorAll('.composition-cable[data-control=\"A\"] .cable-wire').length === 2 && document.querySelectorAll('.composition-cable .plug-ring').length === 4" "the cables are not drawn as the rack's wires with plugs"
ab click '.composition-control[data-control="B"]' >/dev/null 2>&1 || fail "no control B"
ab click '.composition-param[data-box="Synthetic_Gain"][data-param="Gain"]' >/dev/null 2>&1
wait_for "!!document.querySelector('#composition-error')" "the message that a parameter has one control"
is "/already driven by control A/.test(document.querySelector('#composition-error').textContent)" "the message does not say control A drives the parameter"
is "document.querySelectorAll('.composition-target').length === 2" "a parameter was given a second control"

step="assign in the form"
ab select '#composition-assign-control' 'Parameter B' >/dev/null 2>&1 || fail "no control menu"
ab select '#composition-assign-param' 'Synthetic_Gain · Tone' >/dev/null 2>&1 || fail "no parameter menu"
ab click '#composition-assign-add' >/dev/null 2>&1 || fail "no Assign button"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"B\"] .composition-target').length === 1" "control B to drive Tone"
ab fill 'input[aria-label="Scale B Synthetic_Gain Tone"]' '0.5' >/dev/null 2>&1 || fail "no Scale field"
ab fill 'input[aria-label="Offset B Synthetic_Gain Tone"]' '0.25' >/dev/null 2>&1 || fail "no Offset field"
ab click 'button[aria-label="Remove A from Synthetic_Rack_Gain Gain"]' >/dev/null 2>&1 || fail "no Remove assignment button"
wait_for "document.querySelectorAll('.composition-target').length === 2" "the assignment to go"
is "!document.querySelector('.composition-param[data-box=\"Synthetic_Rack_Gain\"][data-param=\"Gain\"].driven')" "the removed assignment is still drawn"
ab click '.composition-control[data-control="A"]' >/dev/null 2>&1 || fail "no control A"
ab click '.composition-param[data-box="Synthetic_Rack_Gain"][data-param="Gain"]' >/dev/null 2>&1
wait_for "document.querySelectorAll('.composition-target').length === 3" "control A on the Rack Gain parameter again"
ab fill 'input[aria-label="Scale A Synthetic_Rack_Gain Gain"]' '2' >/dev/null 2>&1 || fail "no Scale field"
ab fill 'input[aria-label="Offset A Synthetic_Rack_Gain Gain"]' '-0.5' >/dev/null 2>&1 || fail "no Offset field"
is "document.querySelector('input[aria-label=\"Scale B Synthetic_Gain Tone\"]').value === '0.5'" "the scale was not kept"
check_errors

# --- cables ----------------------------------------------------------------------------------
JACK_A='.composition-control-jack[data-control="A"] .jack'
JACK_C='.composition-control-jack[data-control="C"] .jack'
RACK_GAIN='.composition-param[data-box="Synthetic_Rack_Gain"][data-param="Gain"] .jack'
CABLE_STATE="[...document.querySelectorAll('.composition-cable')].map(c => c.dataset.control + ':' + c.dataset.box + ':' + c.dataset.param).sort().join()"

step="change a cable's control by dragging its end to another control's jack"
drag_to "$RACK_GAIN" "$JACK_C"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"C\"] .composition-target').length === 1" "the cable to move to control C"
is "$CABLE_STATE === 'A:Synthetic_Gain:Gain,B:Synthetic_Gain:Tone,C:Synthetic_Rack_Gain:Gain'" "the cable did not move to control C"
is "document.querySelector('input[aria-label=\"Scale C Synthetic_Rack_Gain Gain\"]').value === '2' && document.querySelector('input[aria-label=\"Offset C Synthetic_Rack_Gain Gain\"]').value === '-0.5'" "the moved cable lost its scale and offset"
drag_to "$RACK_GAIN" "$JACK_A"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"A\"] .composition-target').length === 2" "the cable to move back to control A"
is "$CABLE_STATE === 'A:Synthetic_Gain:Gain,A:Synthetic_Rack_Gain:Gain,B:Synthetic_Gain:Tone'" "the cable did not move back to control A"
is "!document.querySelector('.composition-assignment[data-control=\"C\"]')" "control C still has an assignment"

step="remove a cable by dropping its end on nothing"
drag_off "$RACK_GAIN"
wait_for "document.querySelectorAll('.composition-target').length === 2" "the cable to be removed"
is "$CABLE_STATE === 'A:Synthetic_Gain:Gain,B:Synthetic_Gain:Tone' && !document.querySelector('.composition-param.driven[data-box=\"Synthetic_Rack_Gain\"]')" "the cable was not removed"

step="patch a cable from a parameter's jack to a control's"
drag_to "$RACK_GAIN" "$JACK_A"
wait_for "document.querySelectorAll('.composition-target').length === 3" "the cable to be patched"
is "$CABLE_STATE === 'A:Synthetic_Gain:Gain,A:Synthetic_Rack_Gain:Gain,B:Synthetic_Gain:Tone'" "the cable was not patched to control A"
ab fill 'input[aria-label="Scale A Synthetic_Rack_Gain Gain"]' '2' >/dev/null 2>&1 || fail "no Scale field"
ab fill 'input[aria-label="Offset A Synthetic_Rack_Gain Gain"]' '-0.5' >/dev/null 2>&1 || fail "no Offset field"

step="patch a cable from a control's jack to a parameter's"
drag_to "$RACK_GAIN" "$JACK_C"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"C\"] .composition-target').length === 1" "the cable to move to control C"
drag_off "$RACK_GAIN"
wait_for "document.querySelectorAll('.composition-target').length === 2" "the cable to be removed"
drag_to "$JACK_A" "$RACK_GAIN"
wait_for "document.querySelectorAll('.composition-assignment[data-control=\"A\"] .composition-target').length === 2" "the cable from control A to be patched"
is "$CABLE_STATE === 'A:Synthetic_Gain:Gain,A:Synthetic_Rack_Gain:Gain,B:Synthetic_Gain:Tone'" "the cable from control A was not patched"
ab fill 'input[aria-label="Scale A Synthetic_Rack_Gain Gain"]' '2' >/dev/null 2>&1 || fail "no Scale field"
ab fill 'input[aria-label="Offset A Synthetic_Rack_Gain Gain"]' '-0.5' >/dev/null 2>&1 || fail "no Offset field"
check_errors

step="the frame fits the window"
ab set viewport 360 800 >/dev/null 2>&1
wait_for "document.querySelector('.composition-fit').clientWidth < 360" "the narrow window"
fits "narrow"
ab screenshot "$OUT/composition-narrow.png" >/dev/null 2>&1
ab set viewport 1900 1000 >/dev/null 2>&1
wait_for "document.querySelector('.composition-fit').clientWidth > 1000" "the wide window"
fits "wide"
is "document.querySelector('.composition-frame').getBoundingClientRect().width > 1000" "the frame does not widen with the window"
ab screenshot "$OUT/composition-wide.png" >/dev/null 2>&1
ab set viewport 900 1000 >/dev/null 2>&1
wait_for "document.querySelector('.composition-fit').clientWidth > 500 && document.querySelector('.composition-fit').clientWidth < 900" "the resized window"
fits "resized"
is "Math.abs(document.querySelector('.composition-frame').getBoundingClientRect().width - document.querySelector('.composition-fit').clientWidth) < 40" "the frame did not follow the resize"
ab set viewport 1280 1000 >/dev/null 2>&1
wait_for "document.querySelector('.composition-fit').clientWidth > 800" "the window back to its size"
ab screenshot "$OUT/composition-chain.png" >/dev/null 2>&1
check_errors

# --- save and reopen -------------------------------------------------------------------------
step="save"
is "document.querySelector('#composition-save').disabled" "Save is on without a name"
ab fill '#composition-name' 'Gain pair' >/dev/null 2>&1 || fail "no name field"
wait_for "!document.querySelector('#composition-save').disabled" "Save to be on"
ab click '#composition-save' >/dev/null 2>&1 || fail "no Save button"
wait_for "/^\\/compose\\/[0-9a-f]{24}$/.test(location.pathname)" "the address to name the saved composition"
wait_for "!!document.querySelector('#composition-status')" "the Saved message"
ID=$(value "location.pathname.split('/').pop()")
echo "saved composition $ID"
wait_for "!!document.querySelector('#composition-saved a[data-id=\"$ID\"]')" "the composition in My compositions"
is "document.querySelectorAll('#composition-chain li').length === 2" "the chain was lost on saving"
ab screenshot "$OUT/composition-saved.png" >/dev/null 2>&1
check_errors

step="the saved descriptor"
BASE="$BASE" ID="$ID" ROOT="$ROOT" node -e '
  const { validate } = require(process.env.ROOT + "/composition/src/validate");
  const assert = require("assert");
  fetch(process.env.BASE + "/api/compositions/" + process.env.ID, { headers: { Cookie: "mock_user=1" } }).then(r => r.json()).then(body => {
    const c = body.result;
    require("fs").writeFileSync(process.env.ROOT + "/test/out/composition/saved.json", JSON.stringify(c, null, 2));
    assert.deepStrictEqual(validate(c.descriptor), []);
    assert.strictEqual(c.name, "Gain pair");
    assert.deepStrictEqual(c.descriptor.chain.map(b => b.id), ["Synthetic_Gain", "Synthetic_Rack_Gain"]);
    assert.deepStrictEqual(c.descriptor.chain[0].parameters.map(p => p.name), ["Gain", "Tone"]);
    assert.strictEqual(c.descriptor.frame.inputs, 2);
    assert.deepStrictEqual(c.descriptor.assignments, [
      { control: "A", targets: [
        { box: "Synthetic_Gain", parameter: "Gain", scale: 1, offset: 0 },
        { box: "Synthetic_Rack_Gain", parameter: "Gain", scale: 2, offset: -0.5 } ] },
      { control: "B", targets: [{ box: "Synthetic_Gain", parameter: "Tone", scale: 0.5, offset: 0.25 }] } ]);
    assert.deepStrictEqual(Object.keys(c.boxes), ["Synthetic_Gain", "Synthetic_Rack_Gain"]);
    assert.strictEqual(c.boxes.Synthetic_Gain.seoName, "Synthetic_Gain");
  }).catch(e => { console.error(e.message); process.exit(1); });
' || fail "the saved composition is not what was built"

step="reopen"
visit "compose/$ID"
wait_for "document.querySelectorAll('#composition-chain li').length === 2 && !document.querySelector('#composition-loading')" "the saved chain"
is "document.querySelector('#composition-name').value === 'Gain pair'" "the name was not restored"
is "[...document.querySelectorAll('#composition-chain li')].map(li => li.dataset.box).join() === 'Synthetic_Gain,Synthetic_Rack_Gain'" "the chain order was not restored"
is "document.querySelectorAll('.composition-target').length === 3 && document.querySelectorAll('.composition-param.driven').length === 3" "the assignments were not restored"
is "document.querySelector('input[aria-label=\"Offset A Synthetic_Rack_Gain Gain\"]').value === '-0.5' && document.querySelector('input[aria-label=\"Scale A Synthetic_Rack_Gain Gain\"]').value === '2'" "the scale and offset were not restored"
ab screenshot "$OUT/composition-reopened.png" >/dev/null 2>&1

step="change and save again"
ab click 'button[aria-label="Remove Synthetic_Rack_Gain"]' >/dev/null 2>&1 || fail "no Remove button"
wait_for "document.querySelectorAll('#composition-chain li').length === 1 && document.querySelectorAll('.composition-target').length === 2" "the fx and its assignment to go"
ab click '#composition-save' >/dev/null 2>&1 || fail "no Save button"
wait_for "!!document.querySelector('#composition-status')" "the Saved message"
BASE="$BASE" ID="$ID" ROOT="$ROOT" node -e '
  const { validate } = require(process.env.ROOT + "/composition/src/validate");
  const assert = require("assert");
  fetch(process.env.BASE + "/api/compositions/" + process.env.ID, { headers: { Cookie: "mock_user=1" } }).then(r => r.json()).then(body => {
    const c = body.result;
    assert.deepStrictEqual(validate(c.descriptor), []);
    assert.strictEqual(c.descriptor.chain.length, 1);
    assert.deepStrictEqual(Object.keys(c.boxes), ["Synthetic_Gain"]);
    assert.strictEqual(c.descriptor.assignments.length, 2);
  }).catch(e => { console.error(e.message); process.exit(1); });
' || fail "the updated composition is not what was built"
check_errors

step="build"
is "!document.querySelector('#composition-build').disabled" "Build is off for a saved chain"
is "!document.querySelector('#composition-build-result')" "a build is shown before there is one"
ab click '#composition-build' >/dev/null 2>&1 || fail "no Build button"
wait_for "document.querySelectorAll('#composition-build-result [data-platform]').length === 2" "the OWL2 and OWL3 builds"
is "[...document.querySelectorAll('#composition-build-result [data-platform]')].every(d => d.dataset.success === 'true')" "a build did not succeed"
is "/patch\\.syx/.test(document.querySelector('#composition-build-result [data-platform=\"OWL2\"]').textContent)" "the build log is not shown"
is "document.querySelector('#composition-built-link').getAttribute('href') === '/patch/Synthetic_Gain'" "the built patch is not linked"
ab screenshot "$OUT/composition-built.png" >/dev/null 2>&1
check_errors

step="the built patch loads like any other"
ab click '#composition-built-link' >/dev/null 2>&1 || fail "no link to the built patch"
wait_for "/^\\/patch\\/Synthetic_Gain/.test(location.pathname) && /Synthetic Gain/.test(document.body.innerText)" "the built patch page"
ab screenshot "$OUT/composition-built-patch.png" >/dev/null 2>&1
check_errors

step="reopen shows the build"
visit "compose/$ID"
wait_for "document.querySelectorAll('#composition-chain li').length === 1 && !document.querySelector('#composition-loading')" "the saved chain"
is "!!document.querySelector('#composition-built-link')" "the earlier build is not shown on reopening"
check_errors

step="build a box with no source"
visit "compose"
wait_for "!!document.querySelector('#composition-graph') && !document.querySelector('#composition-signin')" "the editor"
add_fx "Rack Button" "Synthetic_Rack_Button"
wait_for "document.querySelectorAll('#composition-chain li').length === 1" "the fx in the chain"
ab fill '#composition-name' 'No source' >/dev/null 2>&1 || fail "no name field"
ab click '#composition-build' >/dev/null 2>&1 || fail "no Build button"
wait_for "!!document.querySelector('#composition-build-result [data-platform=\"OWL2\"][data-success=\"false\"]')" "the failed build"
is "document.querySelectorAll('#composition-build-result [data-platform]').length === 1" "OWL3 was built after OWL2 failed"
is "document.querySelector('.composition-build-errors li').dataset.box === 'Synthetic_Rack_Button' && /No source code available/.test(document.querySelector('.composition-build-errors li').textContent)" "the error does not name the box and the missing source"
is "!document.querySelector('#composition-built-link')" "a failed build has a built patch"
ab screenshot "$OUT/composition-build-failed.png" >/dev/null 2>&1
check_errors

step="not found"
visit "compose/ffffffffffffffffffffffff"
wait_for "!!document.querySelector('#composition-error')" "the not found message"
is "/not found/i.test(document.querySelector('#composition-error').textContent)" "the message does not say the composition is not found"
ab errors --clear >/dev/null 2>&1
ab console --clear >/dev/null 2>&1

[ $status -eq 0 ] && echo "composition smoke ok"
exit $status
