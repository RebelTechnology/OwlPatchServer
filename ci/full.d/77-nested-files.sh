#!/bin/sh
# end to end: '/' in a patch's file names (docs/api.md, "File names"). The real API (node, bin/www) on a throwaway
# Mongo (a docker container named after the session, bound to 127.0.0.1), the mock OpenID Connect provider and the
# preview front door (/api/ to the API, the raw path forwarded), all on 127.0.0.1. test/nested-files/flow.js signs in,
# creates a patch, PUTs and GETs lib/voice.pd through the front door (ETag, 412, the github list, the file on disk
# as UPLOAD_PATH/<id>/lib/voice.pd), checks that traversal attempts (.., %2e%2e, %2F, backslash, NUL, too deep) are
# refused and write or read nothing outside the patch's directory, and deletes the patch with its folder.
# Slow (starts Mongo): full gate only. Needs docker, node, curl and python3.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
for tool in docker node curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "77-nested-files: $tool not found" >&2; exit 1; }
done
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) || exit 1

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-nested
out=build/nested-files
rm -rf "$out"
mkdir -p "$out/uploads" "$out/outside" "$out/dist" || exit 2
echo '<!doctype html><title>nested files check</title>' > "$out/dist/index.html" || exit 2
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" >/dev/null 2>&1
  rm -rf "$out/uploads" "$out/outside"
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
  mongod --bind_ip_all --nojournal > "$out/mongo.id" 2>&1 || { cat "$out/mongo.id"; echo "77-nested-files: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "77-nested-files: mongo did not come up" >&2; exit 1; }
  sleep 1
done

site="http://127.0.0.1:$site_port"
idp="http://127.0.0.1:$idp_port"

echo "== mock provider, API, front door"
node test/oidc/provider.js --port "$idp_port" --client-id opl-client --client-secret opl-client-secret \
  --redirect-uri "$site/api/login/callback" > "$out/idp.log" 2>&1 &
pids="$pids $!"

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="mongodb://127.0.0.1:$mongo_port/owl_nested" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$site" SESSION_SECRET="nested-files-session-secret-0123456789" \
  UPLOAD_PATH="$root/$out/uploads" \
  OIDC_WORDPRESS_ISSUER="$idp" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  SYSEX_PATH="$root/$out/build" JS_PATH="$root/$out/build-js" C_PATH="$root/$out/build-c" JS_BUILD_TYPE=min \
  exec node bin/www
) > "$out/api.log" 2>&1 &
pids="$pids $!"

node test/preview-frontdoor.js "$site_port" "$api_port" "$idp_port" --dist "$out/dist" > "$out/frontdoor.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$site/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$idp/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$out/api.log" "$out/idp.log" "$out/frontdoor.log"
    echo "77-nested-files: the API, provider or front door did not come up" >&2
    exit 1
  fi
  sleep 1
done

echo "== flow"
SITE_URL="$site" IDP_URL="$idp" UPLOAD_DIR="$root/$out/uploads" OUTSIDE_DIR="$root/$out/outside" \
  node test/nested-files/flow.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
if [ "$status" -ne 0 ]; then
  echo "--- api.log (tail)"; tail -n 40 "$out/api.log"
  echo "77-nested-files: the flow failed" >&2
  exit 1
fi
echo "77-nested-files: ok"
