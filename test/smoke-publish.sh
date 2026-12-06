#!/bin/sh
# Browser smoke of the publish checklist (DEL10) and the licence field (DEL18) on the patch page in edit mode,
# against the fixture mock (test/spa-server.js): a private patch failing every check (Publish disabled, items
# tick as the form is filled in), and one passing (Publish enabled, published, licence saved and shown).
#
#   test/smoke-publish.sh      (builds spa/dist if missing; screenshots in test/out/publish)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/publish"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-publish"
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

expect_no_text() {
  got=$(ab get text "$1" 2>&1)
  printf '%s' "$got" | grep -qiF -- "$2" && fail "$1 shows '$2'"
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

# expect_js <expression> <expected output> <what>
expect_js() {
  got=$(ab eval "$1" 2>&1 | sed 's/^"//; s/"$//')
  printf '%s' "$got" | grep -qxF -- "$2" || fail "$3: got '$got', expected '$2'"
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

ab set viewport 1280 1100 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
ab open "$BASE/" >/dev/null 2>&1
ab eval "document.cookie = 'mock_user=1; path=/'" >/dev/null 2>&1

# expect_js against the checklist: <check id> <true|false>
check_is() { expect_js "document.querySelector('#publish-checklist li[data-check=$1]').dataset.ok" "$2" "check $1"; }

edit_mode() {
  visit "patch/$1"
  wait_for "!!document.querySelector('button[title=\"edit patch\"]')" "the edit button"
  ab click 'button[title="edit patch"]' >/dev/null 2>&1 || fail "could not enter edit mode"
  wait_for "!!document.querySelector('#frm-patch-licence')" "edit mode"
}

# --- a private patch that fails every check ----------------------------------------------
step="failing"
edit_mode Publish_Draft
wait_for "!!document.querySelector('#publish-checklist')" "the checklist"
for c in description instructions parameters sysex; do check_is $c false; done
expect_js "String(document.querySelector('input[value=PUBLISHED]').disabled)" true "Publish while checks fail"
expect_js "String(document.querySelector('#frm-patch-licence').value.length)" 0 "the licence of a patch that has none"
ab screenshot "$OUT/checklist-failing.png" >/dev/null 2>&1
check_errors

step="filling in"
ab fill '.patch-library textarea' "Draft description" >/dev/null 2>&1
wait_for "document.querySelector('#publish-checklist li[data-check=description]').dataset.ok === 'true'" "the description to tick"
check_is instructions false
expect_js "String(document.querySelector('input[value=PUBLISHED]').disabled)" true "Publish while some checks fail"
check_errors

# --- a private patch that passes -----------------------------------------------------------
step="passing"
edit_mode Publish_Ready
wait_for "!!document.querySelector('#publish-checklist')" "the checklist"
for c in description instructions parameters sysex; do check_is $c true; done
expect_text '#publish-checklist' "Ready to publish"
expect_js "String(document.querySelector('input[value=PUBLISHED]').disabled)" false "Publish when every check passes"
ab screenshot "$OUT/checklist-passing.png" >/dev/null 2>&1
check_errors

step="publish and licence"
ab fill '#frm-patch-licence' "CC-BY-SA-4.0" >/dev/null 2>&1
ab click 'input[value=PUBLISHED]' >/dev/null 2>&1 || fail "could not choose Publish"
ab click 'button[title="save"]' >/dev/null 2>&1 || fail "could not save"
wait_for "!!(document.querySelector('#patch-licence') && document.querySelector('.patch-visibility'))" "the saved page"
expect_text '#patch-licence' "CC-BY-SA-4.0"
expect_text '.patch-visibility' "PUBLISHED"
ab screenshot "$OUT/published.png" >/dev/null 2>&1
check_errors

step="no licence line when none is specified"
visit "patch/Publish_Draft"
wait_for "!!document.querySelector('.patch-visibility')" "the patch page"
expect_js "String(!!document.querySelector('#patch-licence'))" false "the licence line of a patch that has none"
expect_no_text '.patch-library' "Licence"
check_errors

if [ $status -eq 0 ]; then echo "publish smoke ok (screenshots in $OUT)"; else echo "publish smoke FAILED (screenshots in $OUT)"; fi
exit $status
