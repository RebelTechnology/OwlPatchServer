#!/bin/sh
# DEL2 end to end: the real API (node, bin/www) on a throwaway Mongo (a docker container named after the
# session, bound to 127.0.0.1), the mock OpenID Connect provider, and a tiny /api proxy, all on 127.0.0.1.
# test/oidc/flow.js signs in (WordPress and Google), creates, uploads, edits, stars, deletes and logs out,
# and checks the indexes the API made. Slow (starts Mongo): full gate only. Needs docker and node.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
command -v docker >/dev/null 2>&1 || { echo "60-oidc-flow: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "60-oidc-flow: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "60-oidc-flow: python3 not found" >&2; exit 1; }
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) || exit 1

name=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-oidc
out=build/oidc-flow
rm -rf "$out"
mkdir -p "$out/uploads" || exit 2
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" >/dev/null 2>&1
  rm -rf "$out/uploads"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Four distinct free ports on 127.0.0.1.
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 idp_port=$3 site_port=$4

echo "== mongo ($name-mongo on 127.0.0.1:$mongo_port)"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$out/mongo.id" 2>&1 || { cat "$out/mongo.id"; echo "60-oidc-flow: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "60-oidc-flow: mongo did not come up" >&2; exit 1; }
  sleep 1
done

site="http://127.0.0.1:$site_port"
idp="http://127.0.0.1:$idp_port"

echo "== mock provider, API, proxy"
node test/oidc/provider.js --port "$idp_port" --client-id opl-client --client-secret opl-client-secret \
  --redirect-uri "$site/api/login/callback" > "$out/idp.log" 2>&1 &
pids="$pids $!"

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="mongodb://127.0.0.1:$mongo_port/owl_oidc" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$site" SESSION_SECRET="oidc-flow-session-secret-0123456789" \
  UPLOAD_PATH="$root/$out/uploads" \
  OIDC_WORDPRESS_ISSUER="$idp" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  OIDC_GOOGLE_ISSUER="$idp" OIDC_GOOGLE_CLIENT_ID=opl-client OIDC_GOOGLE_CLIENT_SECRET=opl-client-secret \
  PATCH_BUILDER_PATH=/nonexistent/patch-builder.php HEAVY_BUILD_SCRIPT_PATH=/nonexistent/compile-heavy.sh \
  BUILD_SOURCE_PATH="$root/$out/build-src" BUILD_TEMP_PATH="$root/$out/build-tmp" \
  SYSEX_PATH="$root/$out/build" JS_PATH="$root/$out/build-js" C_PATH="$root/$out/build-c" JS_BUILD_TYPE=min \
  exec node bin/www
) > "$out/api.log" 2>&1 &
pids="$pids $!"

node test/oidc/site-proxy.js "$site_port" "$api_port" > "$out/proxy.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$site/api/patches" 2>/dev/null && curl -fsS -m 3 -o /dev/null "$idp/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$out/api.log" "$out/idp.log" "$out/proxy.log"
    echo "60-oidc-flow: the API, provider or proxy did not come up" >&2
    exit 1
  fi
  sleep 1
done

echo "== flow"
SITE_URL="$site" IDP_URL="$idp" UPLOAD_PATH="$root/$out/uploads" API_DIR="$root/api" \
  MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_oidc" \
  node test/oidc/flow.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
if [ "$status" -ne 0 ]; then
  echo "--- api.log (tail)"; tail -n 40 "$out/api.log"
  echo "60-oidc-flow: the flow failed" >&2
  exit 1
fi
echo "60-oidc-flow: ok"
