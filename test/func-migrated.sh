#!/bin/sh
# Functional UI coverage on MIGRATED LIVE DATA (the migrated-data coverage run). The real, built SPA driven in
# a real browser against the full stack INCLUDING the compiler, seeded with the migration of the operator's
# live-data subset (a live-data subset). It proves, end to end through the UI, the user functions the synthetic
# login/lifecycle flow (test/smoke-flow.sh) and the API-level compiler tests (ci/full.d/72, matrices 71/73/74)
# do not cover together:
#
#   (i)   CREATE -> ADD SOURCE -> COMPILE: in the create UI, upload a source file AND add a github.com source
#         link, press "Save and Compile", and assert the compile succeeds and a build appears (the SysEx
#         download link shows on the patch). This is the create-UI compile path, never exercised before.
#   (ii)  SEARCH: type a term from the migrated data in the search box; assert the list narrows to the matches.
#   (iii) DOWNLOAD: click the SysEx download link of a migrated patch; assert a .syx arrives AND downloadCount
#         increments end to end.
#   (iv)  TAG filter: click a tag from the migrated data; assert the list narrows to that tag's patches.
#   (v)   SORT order: assert the user-visible Latest list order (by creationTimeUtc) on the migrated data.
#
# The stack is the real one with the compiler, wired as the preview stack (test/preview-stack.sh) and the
# API-compiler test (ci/full.d/72) do it, not the compiler-less front door of smoke-flow: a throwaway Mongo
# container; the API (node bin/www) with the upload/build environment; the REAL compiler container
# (opl-compiler, --network none), reached through api/test/int/exec-bridge.js (127.0.0.1 -> docker exec), so no
# compiler port exists; the mock OIDC provider; the API's GitHub source resolution pointed at a local stand-in
# (test/github/contents-mock.js) so the gate reaches no third party; and ONE front door (test/preview-
# frontdoor.js) that serves the SPA at / and proxies /api and /oidc from a single origin, so the browser does
# the whole login flow and every API call against one host. Everything binds 127.0.0.1 only.
#
# SKIPs (exit 0, with a message) when the live-data subset is not on this host, like ci/full.d/92-parity-real.sh.
# Slow (images, a compile, a browser): full gate only. Needs docker, node, python3 and agent-browser. Removes its
# containers and data, also on failure. Timeouts are generous: a compile may take minutes.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/func-migrated"

for tool in docker node python3 agent-browser; do
  command -v "$tool" >/dev/null 2>&1 || { echo "func-migrated: $tool not found" >&2; exit 1; }
done

# --- the live-data subset (a live-data subset), read-only through test/stage-live-subset.sh ------------
subset=${LIVE_SUBSET:-${OPL_ROOT:+$OPL_ROOT/opl-migration}}
if [ -z "$subset" ] || [ ! -d "$subset" ]; then
  echo "func-migrated: SKIP: no live-data subset at '${subset:-\$OPL_ROOT/opl-migration}' (a live-data subset); nothing to check on this host"
  exit 0
fi

rm -rf "$OUT"
mkdir -p "$OUT/uploads" "$OUT/build" "$OUT/build-js" "$OUT/build-c" || exit 2

# A session-named, lower-cased, docker-safe prefix for the containers and the browser session.
name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-func
SESSION="${OPL_SESSION:-local}-func"

dest="$ROOT/build/func-migrated-data"  # the staged subset migrate reads
GAINCURVE="$ROOT/compiler/test/fixtures/Gain/GainCurve.h"
GAINPATCH="$ROOT/compiler/test/fixtures/Gain/GainPatch.hpp"
GITHUB_BLOB_URL="https://github.com/pingdynasty/OwlPatches/blob/blob-src/GainCurve.h"
SECRET="func-migrated-session-secret-0123456789"

status=0
step=""
pids=""
ab() { agent-browser --session "$SESSION" "$@"; }

teardown() {
  ab close >/dev/null 2>&1
  agent-browser container stop >/dev/null 2>&1
  for p in $pids; do kill "$p" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" "$name-compiler" >/dev/null 2>&1
  rm -rf "$OUT/uploads" "$dest"
}
trap teardown EXIT
trap 'exit 130' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(printf '%s' "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}
die() { echo "func-migrated: $*" >&2; exit 1; }

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}
wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }
# A value out of `ab eval`: it prints a JSON string, so strip one pair of surrounding double quotes.
unq() { printf '%s' "$1" | sed -e 's/^"//' -e 's/"$//'; }

# --- build the SPA and the api deps ------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  echo "== building the SPA"
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/spa-build.log" 2>&1 || die "SPA build failed, see $OUT/spa-build.log"
fi
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) > "$OUT/api-install.log" 2>&1 || die "api npm ci failed"

# --- stage the subset and build the compiler image ---------------------------------------
echo "== staging the subset"
test/stage-live-subset.sh "$subset" "$dest" > "$OUT/stage.log" 2>&1 || { cat "$OUT/stage.log"; die "staging failed"; }
cat "$OUT/stage.log"

echo "== compiler image"
image=$(compiler/build.sh 2> "$OUT/image.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$OUT/image.log"; die "compiler image build failed"; }
echo "$image"

# --- the compile time-out: never under 80 s; the API waits it + 30 s, the browser far more --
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
# The browser's default command time-out generously exceeds the whole compile chain (compile + API's extra 30 s).
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=$(( (timeout_s + 150) * 1000 ))}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

# --- free 127.0.0.1 ports ----------------------------------------------------------------
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(5)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 bridge_port=$3 site_port=$4 github_port=$5

SITE="http://127.0.0.1:$site_port"
ISSUER="$SITE/oidc"     # the front door proxies <SITE>/oidc/* to the provider
GITHUB_API="http://127.0.0.1:$github_port"

# --- mongo -------------------------------------------------------------------------------
echo "== $name-mongo on 127.0.0.1:$mongo_port"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$OUT/mongo.id" 2>&1 || { cat "$OUT/mongo.id"; die "could not start mongo"; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -ge 60 ] && die "mongo did not come up"; sleep 1
done
MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_func"

# --- the github contents stand-in (host) -------------------------------------------------
echo "== github mock on 127.0.0.1:$github_port"
node test/github/contents-mock.js --port "$github_port" --file "GainCurve.h=$GAINCURVE" > "$OUT/github.log" 2>&1 &
pids="$pids $!"

# --- exec bridge to the compiler ---------------------------------------------------------
echo "== exec bridge 127.0.0.1:$bridge_port -> $name-compiler:8080"
node api/test/int/exec-bridge.js "$name-compiler" "$bridge_port" > "$OUT/bridge.log" 2>&1 &
pids="$pids $!"

# --- mock OIDC provider behind the front door at /oidc, a fixed admin identity -----------
echo "== mock OIDC provider (admin), front door on $SITE"
node test/preview/oidc-wrapper.js --base "$SITE" --client-id func-client --client-secret func-client-secret \
  > "$OUT/idp.log" 2>&1 &
pids="$pids $!"
i=0
until [ -s "$OUT/idp.log" ] && grep -q '^LISTENING ' "$OUT/idp.log"; do
  i=$((i + 1)); [ "$i" -ge 50 ] && { cat "$OUT/idp.log"; die "the mock provider did not come up"; }
  sleep 0.2
done
idp_port=$(sed -n 's/^LISTENING \([0-9][0-9]*\) .*/\1/p' "$OUT/idp.log")
[ -n "$idp_port" ] || { cat "$OUT/idp.log"; die "could not read the provider port"; }

# --- the API -----------------------------------------------------------------------------
echo "== API on 127.0.0.1:$api_port"
(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$SITE" SESSION_SECRET="$SECRET" \
  UPLOAD_PATH="$OUT/uploads" \
  SYSEX_PATH="$OUT/build" JS_PATH="$OUT/build-js" C_PATH="$OUT/build-c" JS_BUILD_TYPE=min \
  COMPILER_URL="http://127.0.0.1:$bridge_port" COMPILE_TIMEOUT="$timeout_s" \
  GITHUB_API_URL="$GITHUB_API" \
  OIDC_WORDPRESS_ISSUER="$ISSUER" OIDC_WORDPRESS_CLIENT_ID=func-client OIDC_WORDPRESS_CLIENT_SECRET=func-client-secret \
  exec node bin/www
) > "$OUT/api.log" 2>&1 &
pids="$pids $!"

# --- front door --------------------------------------------------------------------------
node test/preview-frontdoor.js "$site_port" "$api_port" "$idp_port" > "$OUT/front.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/oidc/.well-known/openid-configuration" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$GITHUB_API/repos/pingdynasty/OwlPatches/contents/GainCurve.h?ref=blob-src" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    tail -n 30 "$OUT/api.log" "$OUT/front.log" "$OUT/idp.log" "$OUT/github.log"
    die "the API, front door, provider or github mock did not come up"
  fi
  sleep 1
done
echo "up: SPA+API on $SITE, provider at $ISSUER, github mock at $GITHUB_API"

# --- migrate the subset into the database and data dirs ----------------------------------
echo "== migrate --apply (the subset into the stack)"
MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches \
  UPLOAD_PATH="$OUT/uploads" SYSEX_PATH="$OUT/build" JS_PATH="$OUT/build-js" C_PATH="$OUT/build-c" \
  node migrate/migrate.js --source "$dest" --apply --quiet > "$OUT/migrate.log" 2>&1
mstatus=$?
grep -E '^(migrate|SUMMARY)' "$OUT/migrate.log"
[ "$mstatus" -eq 0 ] || { tail -n 30 "$OUT/migrate.log"; die "migrate --apply failed"; }

# --- the published list (the SPA shows the published patches) ----------------------------
curl -fsS -m 30 "$SITE/api/patches" > "$OUT/patches.json" 2>/dev/null || die "could not read /api/patches"
public=$(node -e 'const j=require(process.argv[1]);const a=(j.result||[]).filter(p=>p.published);process.stdout.write(String(a.length))' "$OUT/patches.json")
[ -n "$public" ] && [ "$public" -gt 0 ] 2>/dev/null || die "no published patches after migration"
echo "$public published patches in the migrated list"

# Deterministic samples from the migrated data itself (not hard-coded fixture names): see test/func-samples.js.
samples=$(node test/func-samples.js "$OUT/patches.json" "$SITE" "$dest/sysex") || { echo "$samples"; die "could not compute samples from the migrated data"; }
eval "$samples"
echo "samples:"
echo "  SORT (latest, top 3): $SORT_TOP3"
echo "  SEARCH term '$SEARCH_TERM' -> $SEARCH_COUNT of $public"
echo "  TAG '$TAG_NAME' -> $TAG_COUNT patches"
echo "  DOWNLOAD patch '$DOWNLOAD_SEO' (downloadCount now $DOWNLOAD_COUNT_BEFORE)"

# --- the browser -------------------------------------------------------------------------
ab set viewport 1280 900 >/dev/null 2>&1 || die "agent-browser did not start"

# =========================================================================================
# (v) SORT order on the migrated data: the Latest list shows the public patches by creationTimeUtc, newest first.
# =========================================================================================
step="(v) sort order (latest)"
ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
ab open "$SITE/patches/latest" >/dev/null 2>&1 || fail "could not open the Latest list"
wait_for "document.querySelectorAll('.patch-tile').length === $public" "$public published patch tiles"
got_top3=$(unq "$(ab eval "[...document.querySelectorAll('.patch-tile .patch-title')].slice(0,3).map(e=>e.textContent.trim()).join(' || ')" 2>&1)")
[ "$got_top3" = "$SORT_TOP3" ] || fail "Latest order wrong: UI top 3 = [$got_top3], expected [$SORT_TOP3]"
ab screenshot --full "$OUT/sort-latest.png" >/dev/null 2>&1 || ab screenshot "$OUT/sort-latest.png" >/dev/null 2>&1
check_errors

# =========================================================================================
# (ii) SEARCH narrows the list to the matches.
# =========================================================================================
step="(ii) search"
ab open "$SITE/patches/search" >/dev/null 2>&1 || fail "could not open the search page"
wait_for "document.querySelector('[class*=search-input] input') !== null" "the search box"
ab fill '[class*="search-input"] input' "$SEARCH_TERM" >/dev/null 2>&1 || fail "could not type in the search box"
wait_for "document.querySelectorAll('.patch-tile').length === $SEARCH_COUNT" "the list to narrow to $SEARCH_COUNT matches"
badmatch=$(unq "$(ab eval "const t='$SEARCH_TERM'.toLowerCase(); String([...document.querySelectorAll('.patch-tile')].map(x=>x.innerText).filter(x=>!x.toLowerCase().includes(t)).length)" 2>&1)")
[ "$badmatch" = "0" ] || fail "search shows $badmatch tiles that do not contain '$SEARCH_TERM'"
shown=$(ab get count '.patch-tile' 2>&1)
[ "$shown" = "$SEARCH_COUNT" ] || fail "search shows $shown tiles, expected $SEARCH_COUNT"
ab screenshot --full "$OUT/search.png" >/dev/null 2>&1 || ab screenshot "$OUT/search.png" >/dev/null 2>&1
check_errors

# =========================================================================================
# (iv) TAG filter narrows the list to the tag's patches.
# =========================================================================================
step="(iv) tag filter"
tag_url_seg=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$TAG_NAME")
ab open "$SITE/patches/tags/$tag_url_seg" >/dev/null 2>&1 || fail "could not open the tag filter page"
wait_for "document.querySelectorAll('.tag-filter-button').length > 1" "the tag filter bar"
wait_for "document.querySelectorAll('.patch-tile').length === $TAG_COUNT" "the list to narrow to the tag's $TAG_COUNT patches"
active=$(unq "$(ab eval "[...document.querySelectorAll('.tag-filter-button.active')].map(e=>e.textContent.trim()).join('|')" 2>&1)")
printf '%s' "$active" | grep -qiF -- "$TAG_NAME" || fail "the active tag filter is not '$TAG_NAME' (active: $active)"
shown=$(ab get count '.patch-tile' 2>&1)
[ "$shown" = "$TAG_COUNT" ] || fail "tag filter shows $shown tiles, expected $TAG_COUNT"
ab screenshot --full "$OUT/tag-filter.png" >/dev/null 2>&1 || ab screenshot "$OUT/tag-filter.png" >/dev/null 2>&1
check_errors

# =========================================================================================
# Sign in as the administrator (the mock provider signs in a fixed admin). The whole authorisation-code flow
# runs through the single origin (the front door proxies /oidc), so the browser carries it end to end.
# =========================================================================================
step="admin sign-in"
ab open "$SITE/api/login?provider=wordpress&returnTo=%2Fpatches%2Flatest" >/dev/null 2>&1 || fail "could not start sign-in"
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "sign-in did not land back on Latest"
me=$(ab eval "fetch('/api/me',{credentials:'include'}).then(r=>r.json())" 2>&1)
printf '%s' "$me" | tr -d ' \n' | grep -q '"isAdmin":true' || fail "/api/me is not an admin (got: $me)"
check_errors

# =========================================================================================
# (iii) DOWNLOAD: click the SysEx download link of a migrated patch; a .syx arrives and downloadCount increments.
# =========================================================================================
step="(iii) download"
ab open "$SITE/patch/$DOWNLOAD_SEO#About" >/dev/null 2>&1 || fail "could not open the patch page"
wait_for "document.querySelector('a.sysExDownloadLink') !== null" "the SysEx download link"
syx="$OUT/downloaded.syx"
rm -f "$syx"
ab download 'a.sysExDownloadLink' "$syx" >/dev/null 2>&1 || fail "could not download the .syx through the UI"
if [ ! -s "$syx" ]; then
  fail "no .syx file arrived at $syx"
else
  bytes=$(wc -c < "$syx" | tr -d ' ')
  node compiler/test/syx.js "$syx" 128 > "$OUT/syx-check.log" 2>&1 || { cat "$OUT/syx-check.log"; fail "the downloaded file is not a well-formed .syx ($bytes bytes)"; }
  echo "downloaded $bytes bytes, a well-formed .syx"
fi
after=""
i=0
while [ "$i" -lt 20 ]; do
  after=$(curl -fsS -m 10 "$SITE/api/patch/?seoName=$DOWNLOAD_SEO" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).result.downloadCount))}catch(e){process.stdout.write("")}})')
  [ -n "$after" ] && [ "$after" -gt "$DOWNLOAD_COUNT_BEFORE" ] 2>/dev/null && break
  i=$((i + 1)); sleep 1
done
if [ -n "$after" ] && [ "$after" -gt "$DOWNLOAD_COUNT_BEFORE" ] 2>/dev/null; then
  echo "downloadCount $DOWNLOAD_COUNT_BEFORE -> $after"
else
  fail "downloadCount did not increment (before $DOWNLOAD_COUNT_BEFORE, after '${after:-?}')"
fi
check_errors

# =========================================================================================
# (i) CREATE -> ADD SOURCE -> COMPILE in the create UI: upload a source file and add a github.com source link,
# press "Save and Compile", and assert the compile succeeds and a build appears.
# =========================================================================================
step="(i) create: open the form"
PATCH_NAME="Func Compile Patch"
PATCH_SEO="Func_Compile_Patch"
ab open "$SITE/create-patch" >/dev/null 2>&1 || fail "could not open the create form"
wait_for "document.querySelector('#frm-patch-name') !== null" "the create form"
ab fill '#frm-patch-name' "$PATCH_NAME" >/dev/null 2>&1 || fail "could not type the patch name"
check_errors

# Upload the main source file first (it becomes the main file; it #includes GainCurve.h).
step="(i) upload the main source file"
ab upload '#frm-patch-file' "$GAINPATCH" >/dev/null 2>&1 || fail "could not choose the file to upload"
wait_for "[...document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]')].some(a => a.textContent.includes('GainPatch.hpp'))" "the uploaded file to be listed"
check_errors

# Add the github.com source link (resolved by the API through the local github mock).
step="(i) add the github.com source link"
ab fill '#frm-patch-github_template input[type="url"]' "$GITHUB_BLOB_URL" >/dev/null 2>&1 || fail "could not type the github url"
ab find text "ADD" click >/dev/null 2>&1 || ab click '#frm-patch-github_template button' >/dev/null 2>&1 || fail "could not press ADD"
wait_for "[...document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]')].some(a => a.textContent.includes('github.com'))" "the github link to be listed"
srccount=$(unq "$(ab eval "String(document.querySelectorAll('#patch-add-edit-form a[id^=frm-patch-github_]').length)" 2>&1)")
[ "$srccount" = "2" ] || fail "expected 2 source files in the form, got $srccount"
check_errors

# Save and Compile.
step="(i) save and compile"
ab find text "Save and Compile" click >/dev/null 2>&1 || fail "could not press Save and Compile"
ab wait --url "**/patch/Func_Compile_Patch*" >/dev/null 2>&1 || fail "save did not open the new patch page"
wait_for "document.querySelector('.dialog-header') !== null" "the compile result dialog"
header=$(unq "$(ab get text '.dialog-header' 2>&1)")
printf '%s' "$header" | grep -qiF "Succeeded" || fail "compile did not succeed (dialog: $header)"
ab screenshot --full "$OUT/compile-result.png" >/dev/null 2>&1 || ab screenshot "$OUT/compile-result.png" >/dev/null 2>&1
built=$(curl -fsS -m 30 "$SITE/api/patch/?seoName=$PATCH_SEO" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).result.sysExAvailable))}catch(e){process.stdout.write("")}})')
[ "$built" = "true" ] || fail "the created patch has no SysEx build after compile (sysExAvailable=$built)"
echo "the created patch compiled and has a SysEx build"
# Close the dialog and confirm the build is visible in the UI: the SysEx download link shows on the About tab
# (PatchStats). Click the About tab (the compile left the page on the Source tab); About fetches no source files.
ab find role button click --name "close" >/dev/null 2>&1 || ab click '.dialog-footer button' >/dev/null 2>&1
ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
ab eval "[...document.querySelectorAll('.patch-library > ul.tab-nav > li')].find(li => li.textContent.trim() === 'About').click()" >/dev/null 2>&1 || fail "could not click the About tab"
wait_for "document.querySelector('a.sysExDownloadLink') !== null" "the SysEx download link on the compiled patch"
check_errors

# =========================================================================================
if [ "$status" -eq 0 ]; then
  echo "func-migrated ok (screenshots in $OUT: sort-latest.png, search.png, tag-filter.png, compile-result.png)"
else
  echo "func-migrated FAILED (screenshots in $OUT)"
fi
exit "$status"
