#!/bin/sh
# Starts the test server (bin/testserver ensure runs it, detached, from the exported commit) and exits once it
# is up. It does not keep running: the server is containers with --restart unless-stopped
# (test/testserver-containers.sh), so it outlives this script and the session that ran it. It builds what the
# stack needs, starts Mongo, the compiler and the app container, seeds and compiles the fixture patches and the
# real ones through the front door and Mongo's loopback port, and writes $TESTSERVER_STATE/ready with the commit.
# Not meant to be run by hand; see docs/testserver.md.
#
# Environment: PREVIEW_LIVE_SUBSET (the live-data subset, or "none"; docs/testserver.md), PREVIEW_WEB_PORT (required),
# TESTSERVER_PDLANG_DIR (the installed in-browser compiler, copied to spa/dist/pdlang; issue107), TESTSERVER_PUBLIC_BASE (the tunnel's URL, which sign-in uses; default the local origin), TESTSERVER_STATE (required, the state dir), TESTSERVER_COMMIT (the commit exported here), PREVIEW_NAME
# (container prefix, default testserver).
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
: "${PREVIEW_WEB_PORT:?}" "${TESTSERVER_STATE:?}"
PREVIEW_NAME=${PREVIEW_NAME:-testserver}
PREVIEW_OUT="$ROOT/build/testserver"
export PREVIEW_NAME PREVIEW_OUT PREVIEW_WEB_PORT
# shellcheck source=test/preview-stack.sh
. "$ROOT/test/preview-stack.sh"
# shellcheck source=test/testserver-containers.sh
. "$ROOT/test/testserver-containers.sh"

die() { echo "testserver-serve: $*" >&2; ts_remove; exit 1; }

rm -f "$TESTSERVER_STATE/ready"
PREVIEW_ROOT=$ROOT
rm -rf "$PREVIEW_OUT"
mkdir -p "$PREVIEW_OUT/uploads" "$PREVIEW_OUT/build" "$PREVIEW_OUT/build-js" "$PREVIEW_OUT/build-c" || die "mkdir"
_preview_build || die "could not build the stack"
if [ -n "${TESTSERVER_PDLANG_DIR:-}" ] && [ -f "$TESTSERVER_PDLANG_DIR/version.json" ]; then
  # issue107: the front door serves spa/dist/pdlang (version.json and <commit>/pdlang.{js,wasm.gz}) as nginx does
  rm -rf "$ROOT/spa/dist/pdlang"
  cp -R "$TESTSERVER_PDLANG_DIR" "$ROOT/spa/dist/pdlang" && chmod -R a+rX "$ROOT/spa/dist/pdlang" || die "could not copy pdlang"
  echo "pdlang: $(cat "$ROOT/spa/dist/pdlang/version.json")"
else
  echo "pdlang: NOTE no in-browser compiler installed; the editor's Run will say so"
fi

TS_NAME=$PREVIEW_NAME TS_PORT=$PREVIEW_WEB_PORT TS_ROOT=$ROOT TS_STATE=$TESTSERVER_STATE TS_OUT=$PREVIEW_OUT
TS_COMPILER_IMAGE=$PREVIEW_IMAGE TS_SECRET=$_preview_secret
TS_COMPILE_TIMEOUT=60
TS_PUBLIC_BASE=${TESTSERVER_PUBLIC_BASE:-http://127.0.0.1:$PREVIEW_WEB_PORT}
ts_remove
rm -rf "$TESTSERVER_STATE/mongo"

echo "== $TS_NAME-compiler (internal network, no route out)"
ts_start_compiler || die "could not start the compiler"
i=0
until docker exec "$TS_NAME-compiler" node /check/post.js health > "$PREVIEW_OUT/health.out" 2>&1; do
  i=$((i + 1)); [ "$i" -ge 60 ] && { cat "$PREVIEW_OUT/health.out"; die "the compiler did not start"; }
  sleep 1
done
cat "$PREVIEW_OUT/health.out"
TS_COMPILE_TIMEOUT=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).timeoutS)' "$PREVIEW_OUT/health.out") \
  || die "no timeout in the compiler's health"

echo "== $TS_NAME-mongo"
ts_start_mongo || die "could not start mongo"
i=0
until docker exec "$TS_NAME-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -ge 60 ] && die "mongo did not come up"
  sleep 1
done
mport=$(docker port "$TS_NAME-mongo" 27017/tcp | head -n 1 | sed 's/.*://')
[ -n "$mport" ] || die "no published port for mongo"
_preview_mongo_url="mongodb://127.0.0.1:$mport/owl_preview"

echo "== $TS_NAME-app on 127.0.0.1:$TS_PORT"
ts_start_app || die "could not start the app container"
SITE="http://127.0.0.1:$TS_PORT"
_preview_api_url="$SITE/api"
i=0
until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 90 ]; then docker logs "$TS_NAME-app" 2>&1 | tail -n 20; tail -n 30 "$PREVIEW_OUT/api.log"; die "the API did not come up"; fi
  sleep 1
done

echo "== seeding and compiling the preview patches (one per type)"
API_URL="$_preview_api_url" MONGO_URL="$_preview_mongo_url" SESSION_SECRET="$_preview_secret" API_DIR="$ROOT/api" \
  node "$ROOT/test/preview/seed-and-build.js" "$PREVIEW_OUT/patches.json" || die "seeding/compiling the patches failed"
preview_stack_real_patches || die "could not load the real patches"
echo "== the OWL author with every profile setting (issue112)"
API_URL="$_preview_api_url" MONGO_URL="$_preview_mongo_url" SESSION_SECRET="$_preview_secret" API_DIR="$ROOT/api" \
  node "$ROOT/test/preview/seed-owl-author.js" "$PREVIEW_OUT/patches.json" || die "seeding the OWL author failed"
echo "== checking that every web build is served"
node "$ROOT/test/preview/check-builds.js" "$_preview_api_url" "$PREVIEW_OUT/patches.json" || die "a web build is not served (issue95)"
printf '%s\n' "$TS_PUBLIC_BASE" > "$TESTSERVER_STATE/public-base"
printf '%s\n' "${TESTSERVER_COMMIT:-unknown}" > "$TESTSERVER_STATE/ready"
echo "testserver-serve: serving ${TESTSERVER_COMMIT:-unknown} on $SITE (containers $TS_NAME-app, -compiler, -mongo)"
