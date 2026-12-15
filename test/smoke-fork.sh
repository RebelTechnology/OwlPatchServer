#!/bin/sh
# Browser smoke of More like this and Fork on the patch page, against the fixture mock (test/spa-server.js):
# the More like this row on a published patch, no Fork button when anonymous, the FORK button when signed in on the
# Code tab only (between COMPILE and NIGHT), and forking: the copy opens as a private patch that links back to the
# original, and the original counts one fork.
#
#   test/smoke-fork.sh      (builds spa/dist if missing; screenshots in test/out/fork)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/fork"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-fork"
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


# --- anonymous: the row, the count, no Fork button -----------------------------------------
step="anonymous"
visit "patch/Fork_Source"
wait_for "!!document.querySelector('#related-patches .related-patch')" "the More like this row"
expect_text '#related-patches' "More like this"
expect_text '#related-patches' "Fork_Sibling"
expect_text '#related-patches' "Third Author"
expect_js "String(!!document.querySelector('#fork-count, #fork-of'))" false "the fork line under the tabs (not shown for now)"
expect_js "String(!!document.querySelector('#fork-button'))" false "Fork button for an anonymous user"
expect_js "String(!!document.querySelector('#related-patches a[href=\"/patch/Publish_Draft\"]'))" false "a private patch in the row"
ab screenshot "$OUT/anonymous.png" >/dev/null 2>&1
check_errors

# --- signed in: FORK on the Code tab only, and a fork -------------------------------------------
step="signed in"
ab eval "document.cookie = 'mock_user=1; path=/'" >/dev/null 2>&1
visit "patch/Fork_Source"
wait_for "!!document.querySelector('.tab-nav')" "the patch page"
expect_js "String(!!document.querySelector('#fork-button'))" false "Fork button outside the Code tab"
visit "patch/Fork_Source#Code"
wait_for "!!document.querySelector('.patchcode-toolbar #fork-button, .pd-editor-toolbar #fork-button')" "the FORK button on the Code tab"
ab screenshot "$OUT/patch-page.png" >/dev/null 2>&1
check_errors

step="fork question"
# window.confirm is stubbed so the smoke can answer it; Cancel forks nothing.
ab eval "window.__asked = []; window.__answer = false; window.confirm = m => { window.__asked.push(m); return window.__answer; }; 1" >/dev/null 2>&1
ab click '#fork-button' >/dev/null 2>&1 || fail "could not click FORK"
wait_for "window.__asked.length === 1" "the fork question"
expect_js "String(window.__asked[0].startsWith('Fork \"Fork_Source\"?') && window.__asked[0].includes('The original is not changed.'))" true "the fork question's text"
expect_js "location.pathname" "/patch/Fork_Source" "staying on the original after Cancel"
check_errors

step="fork"
ab eval "window.__answer = true; 1" >/dev/null 2>&1
ab click '#fork-button' >/dev/null 2>&1 || fail "could not click FORK"
wait_for "location.pathname === '/patch/Fork_Source_fork_' && location.hash === '#Code'" "the fork to open on its Code tab"
wait_for "!!document.querySelector('.patchcode-toolbar, .pd-editor-toolbar, .patch-code')" "the Code tab of the fork"
expect_js "String(!!document.querySelector('#fork-count, #fork-of'))" false "the fork line on the copy (not shown for now)"
expect_text '.patch-visibility' "PRIVATE"
ab screenshot "$OUT/fork.png" >/dev/null 2>&1
check_errors

# The API still links the copy to the original and counts the fork (the page does not show them for now).
step="fork link and count"
expect_js "fetch('/api/patch/?seoName=Fork_Source_fork_').then(r => r.json()).then(j => j.result.forkOf.seoName)" "Fork_Source" "the copy's forkOf"
expect_js "fetch('/api/patch/?seoName=Fork_Source').then(r => r.json()).then(j => String(j.result.forkCount))" "1" "the original's fork count"
check_errors

if [ $status -eq 0 ]; then echo "fork smoke ok (screenshots in $OUT)"; else echo "fork smoke FAILED (screenshots in $OUT)"; fi
exit $status
