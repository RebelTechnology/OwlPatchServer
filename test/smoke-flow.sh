#!/bin/sh
# Integrated browser flow: the real, built SPA driven in a real browser against the real
# API, a throwaway Mongo and the mock OpenID Connect provider, all on 127.0.0.1. This is the end to
# end criterion that ci/full.d/60-oidc-flow.sh (which drives the API directly, no browser) does not
# cover: it proves the SPA's own login chooser, create/edit forms, star control, My Patches list and
# logout work against the API through a browser.
#
#   test/smoke-flow.sh            (from the repo root or anywhere; builds spa/dist and api deps if missing)
#
# Wiring (reused from ci/full.d/60-oidc-flow.sh): a Mongo container named after $OPL_SESSION bound to
# 127.0.0.1; node api/bin/www with the OIDC and upload environment; the mock provider; and one front
# door, test/flow-server.js, that serves spa/dist at / and proxies /api to the API from a single
# origin (the SPA's API_END_POINT is always //<host>/api, so the page and the API must share one).
#
# The flow: anonymous state; sign in with WordPress; create a patch, upload a source file, edit it,
# star then unstar it, confirm it in My Patches, delete it; sign in separately with Google; log out
# and confirm the logged-out state. Fails on any agent-browser page/console error and on missing
# expected content (specific text and counts, not just HTTP 200). The browser is headless in its own
# agent-browser session/container named after $OPL_SESSION, closed on exit.
#
# The one-time run against a local WordPress with the real OIDC plugin is DEFERRED (it needs the
# WordPress claim names) and is not attempted here.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/flow"
rm -rf "$OUT"
mkdir -p "$OUT/uploads" || exit 2

command -v docker >/dev/null 2>&1 || { echo "smoke-flow: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "smoke-flow: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "smoke-flow: python3 not found" >&2; exit 1; }
command -v agent-browser >/dev/null 2>&1 || { echo "smoke-flow: agent-browser not found" >&2; exit 1; }

# A session-named, lower-cased, docker-safe prefix for the container and the browser session.
name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-flow
OPL_SESSION="${OPL_SESSION:-local}-flow"
export OPL_SESSION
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
  # The agent-browser wrapper only removes its container when `close` is the first argument;
  # stop the container explicitly so nothing is left running.
  agent-browser container stop >/dev/null 2>&1
  docker rm -f "$name-mongo" >/dev/null 2>&1
  rm -rf "$OUT/uploads"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

# Page errors and console errors since the last check; then clear both. An optional argument is a
# grep pattern of console errors the app logs on purpose at this step.
check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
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

wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }

# The mock provider decides who the next sign-in is; a top-level navigation to the SPA's login link
# then carries the browser through the whole authorisation-code flow and back.
set_identity() {
  curl -fsS -m 5 -o /dev/null -X POST --data "$1" "$IDP/__identity" 2>/dev/null \
    || fail "could not set the mock identity"
}

# --- build the SPA and the API deps ------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/spa-build.log" 2>&1 || { echo "SPA build failed, see $OUT/spa-build.log"; exit 1; }
fi
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) > "$OUT/api-install.log" 2>&1 || exit 1

# --- four free ports on 127.0.0.1 --------------------------------------------------------
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 idp_port=$3 site_port=$4

SITE="http://127.0.0.1:$site_port"
IDP="http://127.0.0.1:$idp_port"

# --- mongo -------------------------------------------------------------------------------
echo "== mongo ($name-mongo on 127.0.0.1:$mongo_port)"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$OUT/mongo.id" 2>&1 \
  || { cat "$OUT/mongo.id"; echo "smoke-flow: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "smoke-flow: mongo did not come up" >&2; exit 1; }
  sleep 1
done

MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_flow"

# A few public patches so the logged-in Latest list has content to show (the lifecycle below acts on
# a patch the user creates, not on these). Synthetic fixtures, not live data.
echo "== seed"
MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches API_DIR="$ROOT/api" \
  node test/seed/seed.js --synthetic --no-pd > "$OUT/seed.log" 2>&1 || { cat "$OUT/seed.log"; echo "smoke-flow: seed failed" >&2; exit 1; }
seeded=$(sed -n 's/^SEEDED \([0-9]*\) .*/\1/p' "$OUT/seed.log")
[ -n "$seeded" ] || { cat "$OUT/seed.log"; echo "smoke-flow: could not read the seed count" >&2; exit 1; }
echo "seeded $seeded patches"

# --- mock provider, API, front door -----------------------------------------------------
echo "== mock provider, API, front door"
node test/oidc/provider.js --port "$idp_port" --client-id opl-client --client-secret opl-client-secret \
  --redirect-uri "$SITE/api/login/callback" > "$OUT/idp.log" 2>&1 &
pids="$pids $!"

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$SITE" SESSION_SECRET="smoke-flow-session-secret-0123456789" \
  UPLOAD_PATH="$OUT/uploads" \
  OIDC_WORDPRESS_ISSUER="$IDP" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  OIDC_GOOGLE_ISSUER="$IDP" OIDC_GOOGLE_CLIENT_ID=opl-client OIDC_GOOGLE_CLIENT_SECRET=opl-client-secret \
  PATCH_BUILDER_PATH=/nonexistent/patch-builder.php HEAVY_BUILD_SCRIPT_PATH=/nonexistent/compile-heavy.sh \
  BUILD_SOURCE_PATH="$OUT/build-src" BUILD_TEMP_PATH="$OUT/build-tmp" \
  SYSEX_PATH="$OUT/build" JS_PATH="$OUT/build-js" C_PATH="$OUT/build-c" JS_BUILD_TYPE=min \
  exec node bin/www
) > "$OUT/api.log" 2>&1 &
pids="$pids $!"

node test/flow-server.js "$site_port" "$api_port" > "$OUT/front.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$IDP/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$OUT/api.log" "$OUT/idp.log" "$OUT/front.log"
    echo "smoke-flow: the API, provider or front door did not come up" >&2
    exit 1
  fi
  sleep 1
done
echo "SPA + API on $SITE, provider on $IDP"

# The anonymous Latest list shows only published patches (the SPA fetches /api/patches and filters on
# `published`); count those from the API so the tile-count assertions match the seed whatever it holds.
public=$(curl -fsS -m 5 "$SITE/api/patches" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const a=Array.isArray(j.result)?j.result:[];process.stdout.write(String(a.filter(p=>p.published).length))}catch(e){process.stdout.write("0")}})')
[ -n "$public" ] && [ "$public" -gt 0 ] 2>/dev/null || { echo "smoke-flow: could not read the public patch count" >&2; exit 1; }
echo "$public published patches in the public list"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }

# =========================================================================================
# The flow
# =========================================================================================

# --- anonymous: My Patches goes to the login chooser -------------------------------------
step="anonymous"
ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
ab open "$SITE/patches/latest" >/dev/null 2>&1 || fail "could not open the Latest list"
wait_for "document.querySelectorAll('.patch-tile').length === $public" "$public published patch tiles"
myp=$(ab get attr '#secondary-nav-bar a[href$="login"]' href 2>&1)
printf '%s' "$myp" | grep -q 'login' || fail "My Patches does not link to login when logged out (got: $myp)"
check_errors

step="login chooser"
ab open "$SITE/login" >/dev/null 2>&1 || fail "could not open the login chooser"
# The WordPress link is always shown; the Google button is hidden until the Google provider is
# configured, so the chooser has at least one link (this flow drives the Google login by URL below).
wait_for "document.querySelectorAll('.content-container a.button').length >= 1" "the chooser links"
expect_text '.content-container' "Sign in"
check_errors

# --- sign in with WordPress (an admin, so the lifecycle can act on its own new patch) -----
step="WordPress sign-in"
set_identity '{"sub":"wp-flow-1","name":"Flow Admin","wp_user_id":4242,"wp_admin":true}'
ab open "$SITE/api/login?provider=wordpress&returnTo=%2Fpatches%2Flatest" >/dev/null 2>&1 \
  || fail "could not start the WordPress login"
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "login did not land back on Latest"
wait_for "document.querySelectorAll('.patch-tile').length >= $public" "the list after login"
# My Patches now points at the my-patches list, not login: the session is live.
myp=$(ab get attr '#secondary-nav-bar a[href$="my-patches"]' href 2>&1)
printf '%s' "$myp" | grep -q 'my-patches' || fail "My Patches does not point at the list after login (got: $myp)"
ab screenshot --full "$OUT/logged-in-latest.png" >/dev/null 2>&1 || ab screenshot "$OUT/logged-in-latest.png" >/dev/null 2>&1
check_errors

# --- create a patch ----------------------------------------------------------------------
PATCH_NAME="Flow Browser Patch"
step="create patch"
ab open "$SITE/create-patch" >/dev/null 2>&1 || fail "could not open the create form"
wait_for "document.querySelector('#frm-patch-name') !== null" "the create form"
ab fill '#frm-patch-name' "$PATCH_NAME" >/dev/null 2>&1 || fail "could not type the patch name"
check_errors

# --- upload a source file ----------------------------------------------------------------
step="upload source file"
printf '// Flow test source\n#include "Patch.h"\n' > "$OUT/Flow.hpp"
ab upload '#frm-patch-file' "$OUT/Flow.hpp" >/dev/null 2>&1 || fail "could not choose the file to upload"
# The uploaded file appears as a link in the "Source Files" fieldset (id frm-patch-github_<n>).
wait_for "[...document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]')].some(a => a.textContent.includes('Flow.hpp'))" "the uploaded file to be listed"
expect_text '#patch-add-edit-form' "Flow.hpp"
check_errors

# Save (no compile: there is no compiler here). Saving redirects to the patch page's Source tab. The
# uploaded file is stored as a relative API URL (/api/patch/<id>/files/Flow.hpp); the Source tab must
# render it (it once crashed on a relative URL: docs/bugfixes.md), with no page or console errors.
step="save new patch"
ab find role button click --name "Save" >/dev/null 2>&1 || ab click '#patch-add-edit-form button.btn-large' >/dev/null 2>&1 || fail "could not press Save"
ab wait --url "**/patch/Flow_Browser_Patch*" >/dev/null 2>&1 || fail "save did not open the new patch page"

step="source tab of the saved patch"
wait_for "document.querySelectorAll('.patch-library > ul.tab-nav > li').length === 4" "the patch page"
wait_for "document.body.innerText.includes('Flow test source')" "the uploaded file's content on the Source tab"
expect_text '.patch-library' "$PATCH_NAME"
expect_text '.patch-library' "Flow.hpp"
ab screenshot --full "$OUT/source-tab.png" >/dev/null 2>&1 || ab screenshot "$OUT/source-tab.png" >/dev/null 2>&1
# The API moved the uploaded file to the patch's own directory (the SPA sent the upload token).
stored=$(ab eval "fetch('/api/patch/?seoName=Flow_Browser_Patch',{credentials:'include'}).then(r=>r.json()).then(j=>j.result.github.join(' '))" 2>&1)
printf '%s' "$stored" | grep -Eq '/api/patch/[a-f0-9]{24}/files/Flow\.hpp' || fail "the saved patch does not store the file under its own id (github: $stored)"
check_errors

# --- edit the patch (rename via the inline editor) ---------------------------------------
step="edit patch"
EDITED_NAME="Flow Browser Patch edited"
ab eval "window.confirm = () => true; window.alert = () => {}" >/dev/null 2>&1
ab click 'button[title="edit patch"]' >/dev/null 2>&1 || fail "no edit control"
wait_for "document.querySelector('.patch-library input[type=text]:not([placeholder])') !== null" "the name editor"
ab fill '.patch-library input[type="text"]:not([placeholder])' "$EDITED_NAME" >/dev/null 2>&1 || fail "could not edit the name"
ab click 'button[title="save"]' >/dev/null 2>&1 || fail "no save control"
wait_for "/Flow_Browser_Patch_edited/.test(location.pathname)" "the renamed patch URL"
expect_text '.patch-library' "$EDITED_NAME"
check_errors

# --- star then unstar --------------------------------------------------------------------
step="star the patch"
ab click 'button[title="star this patch"]' >/dev/null 2>&1 || fail "no star control"
wait_for "document.querySelector('button[title=\"unstar this patch\"]') !== null" "the patch to become starred"
expect_text '.patch-library' "Star"
check_errors

step="unstar the patch"
ab click 'button[title="unstar this patch"]' >/dev/null 2>&1 || fail "no unstar control"
wait_for "document.querySelector('button[title=\"star this patch\"]') !== null" "the patch to become unstarred"
check_errors

# --- My Patches lists the created patch --------------------------------------------------
step="my patches lists the patch"
ab open "$SITE/patches/my-patches" >/dev/null 2>&1 || fail "could not open My Patches"
wait_for "[...document.querySelectorAll('.patch-tile .patch-title')].some(t => t.textContent.includes('$EDITED_NAME'))" "the created patch in My Patches"
expect_text '.content-container' "$EDITED_NAME"
expect_text '.content-container' "Create patch"
ab screenshot --full "$OUT/my-patches.png" >/dev/null 2>&1 || ab screenshot "$OUT/my-patches.png" >/dev/null 2>&1
check_errors

# --- sign in separately with Google (a second provider, a different user) ----------------
step="Google sign-in"
set_identity '{"sub":"g-flow-1","name":"Flow Google User","email":"flow@example.com"}'
ab open "$SITE/api/login?provider=google&returnTo=%2Fpatches%2Flatest" >/dev/null 2>&1 \
  || fail "could not start the Google login"
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "Google login did not land on Latest"
wait_for "document.querySelectorAll('.patch-tile').length >= $public" "the list after Google login"
# A fresh Google user is not the admin, so My Patches has no patches of their own yet but is reachable.
myp=$(ab get attr '#secondary-nav-bar a[href$="my-patches"]' href 2>&1)
printf '%s' "$myp" | grep -q 'my-patches' || fail "My Patches not reachable after Google login (got: $myp)"
whoami_json=$(ab eval "fetch('/api/me',{credentials:'include'}).then(r=>r.json())" 2>&1)
printf '%s' "$whoami_json" | grep -q 'Flow Google User' || fail "/api/me is not the Google user (got: $whoami_json)"
check_errors

# --- delete the created patch (back as the admin owner) ----------------------------------
step="delete the created patch"
set_identity '{"sub":"wp-flow-1","name":"Flow Admin","wp_user_id":4242,"wp_admin":true}'
ab open "$SITE/api/login?provider=wordpress&returnTo=%2Fpatch%2FFlow_Browser_Patch_edited" >/dev/null 2>&1 \
  || fail "could not sign back in as the owner"
ab wait --url "**/patch/Flow_Browser_Patch_edited*" >/dev/null 2>&1 || fail "did not land on the patch page"
wait_for "document.querySelector('button[title=\"delete patch\"]') !== null" "the delete control"
ab eval "window.confirm = () => true; window.alert = () => {}" >/dev/null 2>&1
ab click 'button[title="delete patch"]' >/dev/null 2>&1 || fail "could not press delete"
ab wait --url "**/patches/my-patches" >/dev/null 2>&1 || fail "delete did not redirect to My Patches"
wait_for "[...document.querySelectorAll('.patch-tile .patch-title')].every(t => !t.textContent.includes('$EDITED_NAME'))" "the patch to be gone from My Patches"
expect_no_text '.content-container' "$EDITED_NAME"
check_errors

# --- log out and confirm the logged-out state --------------------------------------------
# The SPA has no logout button; logout is POST /api/logout (with the CSRF header). Drive it the way
# the app would, then reload and confirm the page is back to its logged-out state.
step="log out"
logout_status=$(ab eval "fetch('/api/logout',{method:'POST',headers:{'X-Requested-With':'XMLHttpRequest'},credentials:'include'}).then(r=>r.status)" 2>&1)
printf '%s' "$logout_status" | grep -q '204' || fail "logout did not return 204 (got: $logout_status)"
ab open "$SITE/patches/latest" >/dev/null 2>&1 || fail "could not reload after logout"
wait_for "document.querySelectorAll('.patch-tile').length === $public" "the list after logout"
myp=$(ab get attr '#secondary-nav-bar a[href$="login"]' href 2>&1)
printf '%s' "$myp" | grep -q 'login' || fail "My Patches does not link to login after logout (got: $myp)"
me_after=$(ab eval "fetch('/api/me',{credentials:'include'}).then(r=>r.json())" 2>&1)
printf '%s' "$me_after" | tr -d ' \n' | grep -q '"loggedIn":false' || fail "/api/me is not logged out (got: $me_after)"
check_errors

# =========================================================================================
if [ $status -eq 0 ]; then
  echo "smoke-flow ok (screenshots: $OUT/logged-in-latest.png, $OUT/my-patches.png)"
else
  echo "smoke-flow FAILED (screenshots in $OUT)"
fi
exit $status
