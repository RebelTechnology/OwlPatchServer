#!/bin/sh
# Shared stack for the two preview checks (test/hw-sample.sh, ci/full.d/73-preview.sh): the
# real compiler, Mongo, the API and a single-origin front door, all on 127.0.0.1, with six patches
# (one per compilation type, test/preview/patches.js) seeded and compiled at startup so each patch
# page has a .syx (the device Load/Run control) and a .min.js web build (the Play-tab preview).
#
# Sourced, not run. The caller sets (optionally) PREVIEW_NAME (a docker-safe prefix) and
# PREVIEW_OUT (a scratch directory under build/), then calls, in order:
#
#   preview_stack_prepare    build the SPA, the API deps and the compiler image; pick free ports;
#                            start the front door (SITE is set). The front door answers at once and
#                            502s /api until the API is up, so a caller may create a tunnel on
#                            WEB_PORT now and read its public URL before the backends start.
#   preview_stack_backends   start Mongo, the compiler (no network, reached through exec-bridge),
#                            the API and the mock OIDC provider, then seed and compile the patches
#                            and write the manifest to $PREVIEW_OUT/patches.json.
#   preview_stack_cleanup    stop everything and remove the containers (idempotent).
#
# PREVIEW_WEB_PORT (optional) fixes the front door's port instead of a free one.
#
# The caller arranges to call preview_stack_cleanup on exit and, for a foreground server, on
# SIGTERM. The compiler has no network; the API reaches it through api/test/int/exec-bridge.js
# (127.0.0.1 -> docker exec), so no compiler port is published. The front door (test/preview-
# frontdoor.js) serves spa/dist at /, proxies /api to the API and /oidc to the mock provider, all
# from one origin; it is the only thing a caller exposes.
#
# Login note: the seeded patches are published, so the operator (or the browser check) views every
# patch page, the Play-tab preview and the device Load/Run control anonymously, which is all the
# hardware sample needs. The mock provider (test/preview/oidc-wrapper.js) is wired behind the front
# door with PUBLIC_BASE_URL = SITE (the local origin), so the login chooser and the server-side
# OIDC calls work when SITE is opened directly; signing in through the HTTPS tunnel is not needed
# and not relied on. No real credentials are used anywhere.

PREVIEW_NAME="${PREVIEW_NAME:-$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-preview}"
PREVIEW_OUT="${PREVIEW_OUT:-build/preview}"

# Set by the functions below.
SITE=""
WEB_PORT=""
PREVIEW_PIDS=""
PREVIEW_IMAGE=""
PREVIEW_ROOT=""
_preview_api_port=""
_preview_mongo_port=""
_preview_bridge_port=""
_preview_oidc_port=""
_preview_secret="preview-stack-session-secret-0123456789"
_preview_timeout_s=""

preview_stack_cleanup() {
  for pid in $PREVIEW_PIDS; do kill "$pid" >/dev/null 2>&1; done
  PREVIEW_PIDS=""
  docker rm -f "$PREVIEW_NAME-compiler" "$PREVIEW_NAME-mongo" >/dev/null 2>&1
  rm -rf "$PREVIEW_OUT/uploads" >/dev/null 2>&1
}

_preview_die() { echo "preview-stack: $*" >&2; return 1; }

# The build steps the stack needs: the SPA, the API's dependencies, the compiler image (sets PREVIEW_IMAGE).
# Needs PREVIEW_ROOT and PREVIEW_OUT (created). Also used by test/testserver-serve.sh.
_preview_build() {
  if [ ! -s "$PREVIEW_ROOT/spa/dist/index.html" ]; then
    echo "== building the SPA"
    (cd "$PREVIEW_ROOT/spa" && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
      > "$PREVIEW_OUT/spa-build.log" 2>&1 || { _preview_die "SPA build failed, see $PREVIEW_OUT/spa-build.log"; return 1; }
  fi
  [ -d "$PREVIEW_ROOT/api/node_modules" ] || \
    (cd "$PREVIEW_ROOT/api" && npm ci --no-audit --no-fund --prefer-offline) > "$PREVIEW_OUT/api-install.log" 2>&1 \
    || { _preview_die "api npm ci failed"; return 1; }

  echo "== compiler image"
  PREVIEW_IMAGE=$("$PREVIEW_ROOT/compiler/build.sh" 2> "$PREVIEW_OUT/image.log" | tail -n 1)
  [ -n "$PREVIEW_IMAGE" ] || { tail -n 30 "$PREVIEW_OUT/image.log"; _preview_die "compiler image build failed"; return 1; }
  echo "$PREVIEW_IMAGE"
}

preview_stack_prepare() {
  PREVIEW_ROOT=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd) || PREVIEW_ROOT=$(pwd)
  command -v docker >/dev/null 2>&1 || { _preview_die "docker not found"; return 1; }
  command -v node >/dev/null 2>&1 || { _preview_die "node not found"; return 1; }
  command -v python3 >/dev/null 2>&1 || { _preview_die "python3 not found"; return 1; }

  rm -rf "$PREVIEW_OUT"
  mkdir -p "$PREVIEW_OUT/uploads" "$PREVIEW_OUT/build" "$PREVIEW_OUT/build-js" "$PREVIEW_OUT/build-c" || { _preview_die "mkdir"; return 1; }

  _preview_build || return 1

  _preview_ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || { _preview_die "could not pick ports"; return 1; }
  # shellcheck disable=SC2086
  set -- $_preview_ports
  _preview_mongo_port=$1 _preview_api_port=$2 _preview_bridge_port=$3 WEB_PORT=$4
  # A fixed web port (bin/testserver), when the caller sets one; the others stay free ports.
  [ -n "${PREVIEW_WEB_PORT:-}" ] && WEB_PORT=$PREVIEW_WEB_PORT
  SITE="http://127.0.0.1:$WEB_PORT"

  # The mock OIDC provider: a free port, behind the front door at /oidc.
  _preview_oidc_port=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})') || return 1
  echo "== mock OIDC provider on 127.0.0.1:$_preview_oidc_port (behind $SITE/oidc)"
  node "$PREVIEW_ROOT/test/preview/oidc-wrapper.js" --port "$_preview_oidc_port" --base "$SITE" \
    --client-id opl-client --client-secret opl-client-secret > "$PREVIEW_OUT/idp.log" 2>&1 &
  PREVIEW_PIDS="$PREVIEW_PIDS $!"

  echo "== front door on $SITE (api 127.0.0.1:$_preview_api_port, oidc 127.0.0.1:$_preview_oidc_port)"
  node "$PREVIEW_ROOT/test/preview-frontdoor.js" "$WEB_PORT" "$_preview_api_port" "$_preview_oidc_port" \
    > "$PREVIEW_OUT/front.log" 2>&1 &
  PREVIEW_PIDS="$PREVIEW_PIDS $!"

  _i=0
  until curl -fsS -m 3 -o /dev/null "$SITE/" 2>/dev/null; do
    _i=$((_i + 1))
    [ "$_i" -ge 50 ] && { cat "$PREVIEW_OUT/front.log"; _preview_die "front door did not come up"; return 1; }
    sleep 0.2
  done
  echo "front door up: $SITE"
}

preview_stack_backends() {
  [ -n "$PREVIEW_ROOT" ] || { _preview_die "call preview_stack_prepare first"; return 1; }

  echo "== $PREVIEW_NAME-compiler (no network)"
  docker rm -f "$PREVIEW_NAME-compiler" >/dev/null 2>&1
  docker run -d --init --name "$PREVIEW_NAME-compiler" --network none \
    --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
    --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
    -v "$PREVIEW_ROOT/compiler/test:/check:ro" \
    "$PREVIEW_IMAGE" > "$PREVIEW_OUT/compiler.id" 2>&1 \
    || { cat "$PREVIEW_OUT/compiler.id"; _preview_die "could not start the compiler"; return 1; }
  if ! docker exec "$PREVIEW_NAME-compiler" node /check/post.js health > "$PREVIEW_OUT/health.out" 2>&1; then
    cat "$PREVIEW_OUT/health.out"; docker logs "$PREVIEW_NAME-compiler" 2>&1 | tail -n 20
    _preview_die "the compiler did not start"; return 1
  fi
  cat "$PREVIEW_OUT/health.out"
  _preview_timeout_s=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).timeoutS)' "$PREVIEW_OUT/health.out") || return 1

  echo "== $PREVIEW_NAME-mongo on 127.0.0.1:$_preview_mongo_port"
  docker rm -f "$PREVIEW_NAME-mongo" >/dev/null 2>&1
  docker run -d --name "$PREVIEW_NAME-mongo" -p "127.0.0.1:$_preview_mongo_port:27017" --tmpfs /data/db mongo:4.4 \
    mongod --bind_ip_all --nojournal > "$PREVIEW_OUT/mongo.id" 2>&1 \
    || { cat "$PREVIEW_OUT/mongo.id"; _preview_die "could not start mongo"; return 1; }
  _i=0
  until docker exec "$PREVIEW_NAME-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
    _i=$((_i + 1))
    [ "$_i" -ge 60 ] && { _preview_die "mongo did not come up"; return 1; }
    sleep 1
  done
  _preview_mongo_url="mongodb://127.0.0.1:$_preview_mongo_port/owl_preview"

  echo "== exec bridge 127.0.0.1:$_preview_bridge_port -> $PREVIEW_NAME-compiler:8080"
  node "$PREVIEW_ROOT/api/test/int/exec-bridge.js" "$PREVIEW_NAME-compiler" "$_preview_bridge_port" > "$PREVIEW_OUT/bridge.log" 2>&1 &
  PREVIEW_PIDS="$PREVIEW_PIDS $!"

  echo "== API on 127.0.0.1:$_preview_api_port"
  (
    cd "$PREVIEW_ROOT/api" || exit 2
    NODE_ENV=staging API_PORT="$_preview_api_port" \
    MONGO_CONNECTION_STRING="$_preview_mongo_url" MONGO_COLLECTION=patches \
    PUBLIC_BASE_URL="$SITE" SESSION_SECRET="$_preview_secret" \
    UPLOAD_PATH="$PREVIEW_OUT/uploads" \
    SYSEX_PATH="$PREVIEW_OUT/build" JS_PATH="$PREVIEW_OUT/build-js" C_PATH="$PREVIEW_OUT/build-c" JS_BUILD_TYPE=min \
    COMPILER_URL="http://127.0.0.1:$_preview_bridge_port" COMPILE_TIMEOUT="$_preview_timeout_s" \
    OIDC_WORDPRESS_ISSUER="$SITE/oidc" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
    exec node bin/www
  ) > "$PREVIEW_OUT/api.log" 2>&1 &
  PREVIEW_PIDS="$PREVIEW_PIDS $!"

  _i=0
  until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null; do
    _i=$((_i + 1))
    if [ "$_i" -ge 60 ]; then
      tail -n 30 "$PREVIEW_OUT/api.log" "$PREVIEW_OUT/bridge.log"
      _preview_die "the API did not come up"; return 1
    fi
    sleep 1
  done

  echo "== seeding and compiling the preview patches (one per type)"
  API_URL="http://127.0.0.1:$_preview_api_port" MONGO_URL="$_preview_mongo_url" SESSION_SECRET="$_preview_secret" \
    API_DIR="$PREVIEW_ROOT/api" \
    node "$PREVIEW_ROOT/test/preview/seed-and-build.js" "$PREVIEW_OUT/patches.json" \
    || { tail -n 40 "$PREVIEW_OUT/api.log"; _preview_die "seeding/compiling the patches failed"; return 1; }

  echo "preview backends up; $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$PREVIEW_OUT/patches.json") patches built"
}

# Optional, after preview_stack_backends (bin/testserver only, issue43): load a representative subset of the
# real patches from the operator's live-data subset, as the real library will be loaded (migrate/migrate.js
# --apply), and compile those whose sources are uploaded. The subset is $PREVIEW_LIVE_SUBSET, else
# $OPL_ROOT/opl-migration, else $LOOP_ROOT/opl-migration; "none" turns it off. Without it, or when staging or
# selection fails, this says so and returns 0: the server then has the fixtures only.
preview_stack_real_patches() {
  _subset=${PREVIEW_LIVE_SUBSET:-}
  [ -z "$_subset" ] && [ -n "${OPL_ROOT:-}" ] && _subset=$OPL_ROOT/opl-migration
  [ -z "$_subset" ] && [ -n "${LOOP_ROOT:-}" ] && _subset=$LOOP_ROOT/opl-migration
  if [ -z "$_subset" ] || [ "$_subset" = none ] || [ ! -d "$_subset" ]; then
    echo "== real patches: no live-data subset at '${_subset:-unset}'; the fixtures only"
    return 0
  fi
  echo "== real patches from $_subset"
  _staged="$PREVIEW_OUT/live-staged"; _sel="$PREVIEW_OUT/live-selected"
  if ! "$PREVIEW_ROOT/test/stage-live-subset.sh" "$_subset" "$_staged" > "$PREVIEW_OUT/live-stage.log" 2>&1 \
     || ! node "$PREVIEW_ROOT/test/preview/seed-real.js" select "$_staged" "$_sel" > "$PREVIEW_OUT/live-select.log" 2>&1; then
    tail -n 5 "$PREVIEW_OUT/live-stage.log" "$PREVIEW_OUT/live-select.log" 2>/dev/null
    echo "== real patches: could not stage or select them; the fixtures only"
    rm -rf "$_staged" "$_sel"; return 0
  fi
  tail -n 1 "$PREVIEW_OUT/live-select.log"
  if ! ( cd "$PREVIEW_ROOT" && node migrate/migrate.js --source "$_sel" --mongo "$_preview_mongo_url" --collection patches \
           --uploads "$PREVIEW_OUT/uploads" --sysex "$PREVIEW_OUT/build" --js "$PREVIEW_OUT/build-js" --c "$PREVIEW_OUT/build-c" \
           --apply --quiet ) > "$PREVIEW_OUT/live-migrate.log" 2>&1; then
    tail -n 10 "$PREVIEW_OUT/live-migrate.log"
    _preview_die "loading the real patches failed"; return 1
  fi
  grep '^SUMMARY' "$PREVIEW_OUT/live-migrate.log"
  API_URL="${_preview_api_url:-http://127.0.0.1:$_preview_api_port}" MONGO_URL="$_preview_mongo_url" SESSION_SECRET="$_preview_secret" \
    API_DIR="$PREVIEW_ROOT/api" node "$PREVIEW_ROOT/test/preview/seed-real.js" build "$_sel" \
    || { _preview_die "compiling the real patches failed"; return 1; }
  rm -rf "$_staged"
  return 0
}
