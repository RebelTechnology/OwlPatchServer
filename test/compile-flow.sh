#!/bin/sh
# Create, compile and edit a patch through the pages, with the real compiler. The real, built SPA is driven in a
# real browser against the real API, a throwaway Mongo, the real compiler container and the mock OpenID Connect
# provider, all on 127.0.0.1. The flow:
#
#   1. sign in; on the create page name a patch and upload its two source files; Save and Compile
#   2. the compile dialog reports success; the patch page shows the device build (SysEx) and the web build (JS);
#      the downloaded .syx is well formed and the downloaded web build loads and produces sound
#   3. on the edit page replace the main source with an edited one; Save and Compile again
#   4. the patch is rebuilt: the stored .syx differs from the first build and its build time moved on, and the
#      rebuilt web build still loads
#
# Nothing here depends on live data, so the check always runs. It fails on a failed save, compile or rebuild, on
# a missing build, on page errors and on console errors. At most one compile container runs, named after the
# session and without a network; the API reaches it through api/test/int/exec-bridge.js (127.0.0.1 -> docker exec),
# so no compiler port exists. Removes its containers, processes and data, also on failure.
#
#   test/compile-flow.sh        (builds spa/dist and the API's dependencies if missing)
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/compile-flow"

for tool in docker node python3 curl agent-browser; do
  command -v "$tool" >/dev/null 2>&1 || { echo "compile-flow: $tool not found" >&2; exit 1; }
done

rm -rf "$OUT"
mkdir -p "$OUT/uploads" "$OUT/build" "$OUT/build-js" "$OUT/build-c" "$OUT/src" "$OUT/edit" "$OUT/dl" || exit 2

name=$(printf '%s' "${OPL_SESSION:-${LOOP_SESSION:-opl-dev}}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-cflow
SESSION="${OPL_SESSION:-${LOOP_SESSION:-local}}-cflow"

FIXTURE="$ROOT/compiler/test/fixtures/Gain"
SECRET="compile-flow-session-secret-0123456789"
PATCH_NAME="Compile Flow Patch"
PATCH_SEO="Compile_Flow_Patch"

status=0
step=""
pids=""
ab() { agent-browser --session "$SESSION" "$@"; }

teardown() {
  ab close >/dev/null 2>&1
  agent-browser container stop >/dev/null 2>&1
  for p in $pids; do kill "$p" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" "$name-compiler" >/dev/null 2>&1
  rm -rf "$OUT/uploads"
}
trap teardown EXIT
trap 'exit 130' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(printf '%s' "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}
die() { echo "compile-flow: $*" >&2; exit 1; }

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}
wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }
# A value out of `ab eval`: it prints a JSON string, so strip one pair of surrounding double quotes.
unq() { printf '%s' "$1" | sed -e 's/^"//' -e 's/"$//'; }

# One field of the patch record, as the API serves it.
patch_field() {
  curl -fsS -m 30 "$SITE/api/patch/?seoName=$PATCH_SEO" 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s).result[process.argv[1]];process.stdout.write(v===undefined?"":String(v))}catch(e){}})' "$1"
}

# Presses Save and Compile and waits for the compile dialog; its header must say the compile succeeded.
save_and_compile() {
  ab find text "Save and Compile" click >/dev/null 2>&1 || { fail "could not press Save and Compile"; return 1; }
  wait_for "document.querySelector('.dialog-header') !== null" "the compile result dialog"
  header=$(unq "$(ab get text '.dialog-header' 2>&1)")
  printf '%s' "$header" | grep -qiF "Succeeded" || { fail "compile did not succeed (dialog: $header)"; return 1; }
  return 0
}

# --- build the SPA and the API deps ------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  echo "== building the SPA"
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/spa-build.log" 2>&1 || die "SPA build failed, see $OUT/spa-build.log"
fi
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) > "$OUT/api-install.log" 2>&1 || die "api npm ci failed"

# --- the sources: the fixture patch, and an edited main source that changes the build ----
cp "$FIXTURE/GainPatch.hpp" "$FIXTURE/GainCurve.h" "$OUT/src/" || die "missing fixture sources"
cp "$FIXTURE/GainCurve.h" "$OUT/edit/" || die "missing fixture sources"
node -e '
const fs = require("fs");
const [from, to] = process.argv.slice(1);
const src = fs.readFileSync(from, "utf8");
const edited = src.replace("multiply(gain)", "multiply(gain * 0.5f)");
if (edited === src) { console.error("the edit did not change the source"); process.exit(1); }
fs.writeFileSync(to, edited);
' "$OUT/src/GainPatch.hpp" "$OUT/edit/GainPatch.hpp" || die "could not write the edited source"

# --- the compiler image and its one container --------------------------------------------
echo "== compiler image"
image=$(compiler/build.sh 2> "$OUT/image.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$OUT/image.log"; die "compiler image build failed"; }
echo "$image"

echo "== $name-compiler (no network)"
docker rm -f "$name-compiler" >/dev/null 2>&1
docker run -d --init --name "$name-compiler" --network none \
  --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
  -v "$ROOT/compiler/test:/check:ro" \
  "$image" > "$OUT/compiler.id" 2>&1 || { cat "$OUT/compiler.id"; die "could not start the compiler"; }
if ! docker exec "$name-compiler" node /check/post.js health > "$OUT/health.out" 2>&1; then
  cat "$OUT/health.out"; docker logs "$name-compiler" 2>&1 | tail -n 20; die "the compiler did not start"
fi
cat "$OUT/health.out"
timeout_s=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).timeoutS)' "$OUT/health.out") || die "could not read the compile time-out"
[ "$timeout_s" -ge 80 ] 2>/dev/null || die "the compile time-out is under 80 s ($timeout_s)"
# The browser waits for the whole compile chain: the compile, and the API's extra 30 s.
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=$(( (timeout_s + 150) * 1000 ))}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

# --- free 127.0.0.1 ports ----------------------------------------------------------------
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 bridge_port=$3 site_port=$4

SITE="http://127.0.0.1:$site_port"
ISSUER="$SITE/oidc"     # the front door proxies <SITE>/oidc/* to the provider

# --- mongo -------------------------------------------------------------------------------
echo "== $name-mongo on 127.0.0.1:$mongo_port"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$OUT/mongo.id" 2>&1 || { cat "$OUT/mongo.id"; die "could not start mongo"; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -ge 60 ] && die "mongo did not come up"; sleep 1
done
MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_cflow"

# --- exec bridge, mock provider, API, front door -----------------------------------------
echo "== exec bridge 127.0.0.1:$bridge_port -> $name-compiler"
node api/test/int/exec-bridge.js "$name-compiler" "$bridge_port" > "$OUT/bridge.log" 2>&1 &
pids="$pids $!"

echo "== mock OIDC provider, API on 127.0.0.1:$api_port, front door on $SITE"
node test/preview/oidc-wrapper.js --base "$SITE" --client-id cflow-client --client-secret cflow-client-secret \
  > "$OUT/idp.log" 2>&1 &
pids="$pids $!"
i=0
until grep -q '^LISTENING ' "$OUT/idp.log" 2>/dev/null; do
  i=$((i + 1)); [ "$i" -ge 50 ] && { cat "$OUT/idp.log"; die "the mock provider did not come up"; }
  sleep 0.2
done
idp_port=$(sed -n 's/^LISTENING \([0-9][0-9]*\) .*/\1/p' "$OUT/idp.log")
[ -n "$idp_port" ] || { cat "$OUT/idp.log"; die "could not read the provider port"; }

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$SITE" SESSION_SECRET="$SECRET" \
  UPLOAD_PATH="$OUT/uploads" \
  SYSEX_PATH="$OUT/build" JS_PATH="$OUT/build-js" C_PATH="$OUT/build-c" JS_BUILD_TYPE=min \
  COMPILER_URL="http://127.0.0.1:$bridge_port" COMPILE_TIMEOUT="$timeout_s" \
  OIDC_WORDPRESS_ISSUER="$ISSUER" OIDC_WORDPRESS_CLIENT_ID=cflow-client OIDC_WORDPRESS_CLIENT_SECRET=cflow-client-secret \
  exec node bin/www
) > "$OUT/api.log" 2>&1 &
pids="$pids $!"

node test/preview-frontdoor.js "$site_port" "$api_port" "$idp_port" > "$OUT/front.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/oidc/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    tail -n 30 "$OUT/api.log" "$OUT/front.log" "$OUT/idp.log"
    die "the API, front door or provider did not come up"
  fi
  sleep 1
done
echo "up: SPA + API on $SITE, provider at $ISSUER"

ab set viewport 1280 900 >/dev/null 2>&1 || die "agent-browser did not start"

# =========================================================================================
step="sign in"
ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
ab open "$SITE/api/login?provider=wordpress&returnTo=%2Fpatches%2Flatest" >/dev/null 2>&1 || fail "could not start sign-in"
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "sign-in did not land back on Latest"
me=$(ab eval "fetch('/api/me',{credentials:'include'}).then(r=>r.json())" 2>&1)
printf '%s' "$me" | tr -d ' \n' | grep -q '"isAdmin":true' || fail "/api/me is not an admin (got: $me)"
check_errors

# =========================================================================================
# Create: name the patch, upload its two source files, Save and Compile.
# =========================================================================================
step="create: fill in the form"
ab open "$SITE/create-patch" >/dev/null 2>&1 || fail "could not open the create form"
wait_for "document.querySelector('#frm-patch-name') !== null" "the create form"
ab fill '#frm-patch-name' "$PATCH_NAME" >/dev/null 2>&1 || fail "could not type the patch name"
# The first file uploaded becomes the main source.
ab upload '#frm-patch-file' "$OUT/src/GainPatch.hpp" >/dev/null 2>&1 || fail "could not choose GainPatch.hpp"
wait_for "[...document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]')].some(a => a.textContent.includes('GainPatch.hpp'))" "GainPatch.hpp to be listed"
ab upload '#frm-patch-file' "$OUT/src/GainCurve.h" >/dev/null 2>&1 || fail "could not choose GainCurve.h"
wait_for "document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]').length === 2" "both source files to be listed"
check_errors

step="create: save and compile"
if save_and_compile; then
  ab wait --url "**/patch/$PATCH_SEO*" >/dev/null 2>&1 || fail "save did not open the new patch page"
  ab screenshot --full "$OUT/created.png" >/dev/null 2>&1 || ab screenshot "$OUT/created.png" >/dev/null 2>&1
fi
check_errors

# =========================================================================================
# The first build: the patch page shows both builds and they are good.
# =========================================================================================
step="first build: the patch record"
[ "$(patch_field sysExAvailable)" = "true" ] || fail "the created patch has no device build (sysExAvailable=$(patch_field sysExAvailable))"
[ "$(patch_field jsAvailable)" = "true" ] || fail "the created patch has no web build (jsAvailable=$(patch_field jsAvailable))"
id=$(patch_field _id)
[ -n "$id" ] || fail "could not read the patch id"
built1=$(patch_field sysExLastUpdated)
[ -n "$built1" ] || fail "the created patch has no build time"

step="first build: the patch page"
ab find role button click --name "close" >/dev/null 2>&1 || ab click '.dialog-footer button' >/dev/null 2>&1
ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
ab eval "[...document.querySelectorAll('.patch-library > ul.tab-nav > li')].find(li => li.textContent.trim() === 'About').click()" >/dev/null 2>&1 || fail "could not click the About tab"
wait_for "document.querySelector('a.sysExDownloadLink') !== null" "the device build link on the patch page"
wait_for "document.querySelector('a.jsDownloadLink') !== null" "the web build link on the patch page"
ab screenshot --full "$OUT/first-build.png" >/dev/null 2>&1 || ab screenshot "$OUT/first-build.png" >/dev/null 2>&1
check_errors

step="first build: the files"
curl -fsS -m 60 -o "$OUT/dl/first.syx" "$SITE/api/builds/$id?format=sysex" 2>/dev/null || fail "could not download the device build"
curl -fsS -m 60 -o "$OUT/dl/first.min.js" "$SITE/api/builds/$id?format=js" 2>/dev/null || fail "could not download the web build"
node compiler/test/syx.js "$OUT/dl/first.syx" 1024 > "$OUT/dl/first-syx.log" 2>&1 || { cat "$OUT/dl/first-syx.log"; fail "the device build is not a well-formed .syx"; }
node compiler/test/webjs.js "$OUT/dl/first.min.js" "$PATCH_SEO" Gain > "$OUT/dl/first-js.log" 2>&1 || { cat "$OUT/dl/first-js.log"; fail "the web build does not load and run"; }

# =========================================================================================
# Edit: replace the main source on the edit page and compile again.
# =========================================================================================
step="edit: open the edit page"
# The edit page reads the patch from the app's store, which the patch page fills: move to it inside the app, as
# the Code tab's edit control does, instead of loading the URL afresh.
ab eval "history.pushState({}, '', '/edit-patch/$PATCH_SEO'); dispatchEvent(new PopStateEvent('popstate')); 1" >/dev/null 2>&1 || fail "could not open the edit page"
wait_for "document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]').length === 2" "the patch's two source files on the edit page"
nm=$(unq "$(ab eval "document.querySelector('#frm-patch-name').value" 2>&1)")
[ "$nm" = "$PATCH_NAME" ] || fail "the edit page shows the name '$nm', expected '$PATCH_NAME'"
check_errors

step="edit: replace the main source"
ab eval "[...document.querySelectorAll('#patch-add-edit-form .row')].find(r => r.textContent.includes('GainPatch.hpp') && r.querySelector('button')).querySelector('button.remove-source, button:last-of-type').click()" >/dev/null 2>&1 || fail "could not remove GainPatch.hpp"
wait_for "document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]').length === 1" "the old main source to be removed"
ab upload '#frm-patch-file' "$OUT/edit/GainPatch.hpp" >/dev/null 2>&1 || fail "could not choose the edited GainPatch.hpp"
wait_for "document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]').length === 2" "the edited source to be listed"
ab screenshot --full "$OUT/edit-form.png" >/dev/null 2>&1 || ab screenshot "$OUT/edit-form.png" >/dev/null 2>&1
check_errors

step="edit: save and compile"
# The first build's time is in whole seconds or milliseconds; make sure the rebuild cannot share it.
sleep 2
if save_and_compile; then
  ab wait --url "**/patch/$PATCH_SEO*" >/dev/null 2>&1 || fail "the edit did not return to the patch page"
fi
check_errors

# =========================================================================================
# The rebuild: the stored builds are new and still good.
# =========================================================================================
step="rebuild: the patch record"
[ "$(patch_field sysExAvailable)" = "true" ] || fail "the edited patch has no device build"
[ "$(patch_field jsAvailable)" = "true" ] || fail "the edited patch has no web build"
built2=$(patch_field sysExLastUpdated)
[ -n "$built2" ] && [ "$built2" != "$built1" ] || fail "the build time did not move on after the edit (was '$built1', now '$built2')"
[ -z "$(patch_field buildFailures)" ] || fail "the edited patch records a failed compile"

step="rebuild: the files"
curl -fsS -m 60 -o "$OUT/dl/second.syx" "$SITE/api/builds/$id?format=sysex" 2>/dev/null || fail "could not download the rebuilt device build"
curl -fsS -m 60 -o "$OUT/dl/second.min.js" "$SITE/api/builds/$id?format=js" 2>/dev/null || fail "could not download the rebuilt web build"
node compiler/test/syx.js "$OUT/dl/second.syx" 1024 > "$OUT/dl/second-syx.log" 2>&1 || { cat "$OUT/dl/second-syx.log"; fail "the rebuilt device build is not a well-formed .syx"; }
node compiler/test/webjs.js "$OUT/dl/second.min.js" "$PATCH_SEO" Gain > "$OUT/dl/second-js.log" 2>&1 || { cat "$OUT/dl/second-js.log"; fail "the rebuilt web build does not load and run"; }
cmp -s "$OUT/dl/first.syx" "$OUT/dl/second.syx" && fail "the device build is the same after the edit"
cmp -s "$OUT/dl/first.min.js" "$OUT/dl/second.min.js" && fail "the web build is the same after the edit"

step="rebuild: the patch page"
ab open "$SITE/patch/$PATCH_SEO#About" >/dev/null 2>&1 || fail "could not open the patch page"
wait_for "document.querySelector('a.sysExDownloadLink') !== null" "the device build link after the edit"
wait_for "document.querySelector('a.jsDownloadLink') !== null" "the web build link after the edit"
ab screenshot --full "$OUT/rebuilt.png" >/dev/null 2>&1 || ab screenshot "$OUT/rebuilt.png" >/dev/null 2>&1
check_errors

# =========================================================================================
if [ "$status" -eq 0 ]; then
  echo "compile-flow ok (screenshots in $OUT: created.png, first-build.png, edit-form.png, rebuilt.png)"
else
  echo "compile-flow FAILED (screenshots in $OUT)"
  echo "--- api.log (tail)"; tail -n 30 "$OUT/api.log"
fi
exit "$status"
