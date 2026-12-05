#!/bin/sh
# end to end: the pdlang compile proxy (/api/compile/, docs/api.md "Compile proxy"). The real API (node, bin/www)
# on a throwaway Mongo (a docker container named after the session, bound to 127.0.0.1), the mock OpenID Connect
# provider, a stub of the pd-editor compile service (test/compile-proxy/stub-service.js, with the real service's
# Host, content-type and size checks) and the preview front door (/api/ to the API), all on 127.0.0.1.
# test/compile-proxy/flow.js gets 401 signed out, signs in, compiles through the proxy and logs out.
# Slow (starts Mongo): full gate only. Needs docker, node, curl and python3.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
for tool in docker node curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "75-compile-proxy: $tool not found" >&2; exit 1; }
done
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) || exit 1

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-cproxy
out=build/compile-proxy
max_body=4194304
rm -rf "$out"
mkdir -p "$out/uploads" "$out/dist" || exit 2
echo '<!doctype html><title>compile proxy check</title>' > "$out/dist/index.html" || exit 2
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" >/dev/null 2>&1
  rm -rf "$out/uploads"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Five distinct free ports on 127.0.0.1.
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(5)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 idp_port=$3 site_port=$4 stub_port=$5

echo "== mongo ($name-mongo on 127.0.0.1:$mongo_port)"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$out/mongo.id" 2>&1 || { cat "$out/mongo.id"; echo "75-compile-proxy: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "75-compile-proxy: mongo did not come up" >&2; exit 1; }
  sleep 1
done

site="http://127.0.0.1:$site_port"
idp="http://127.0.0.1:$idp_port"
stub="http://127.0.0.1:$stub_port"

echo "== mock provider, stub compile service, API, front door"
node test/oidc/provider.js --port "$idp_port" --client-id opl-client --client-secret opl-client-secret \
  --redirect-uri "$site/api/login/callback" > "$out/idp.log" 2>&1 &
pids="$pids $!"

node test/compile-proxy/stub-service.js --port "$stub_port" --max-body "$max_body" > "$out/stub.log" 2>&1 &
pids="$pids $!"

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="mongodb://127.0.0.1:$mongo_port/owl_cproxy" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$site" SESSION_SECRET="compile-proxy-session-secret-0123456789" \
  UPLOAD_PATH="$root/$out/uploads" \
  OIDC_WORDPRESS_ISSUER="$idp" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  SYSEX_PATH="$root/$out/build" JS_PATH="$root/$out/build-js" C_PATH="$root/$out/build-c" JS_BUILD_TYPE=min \
  PDLANG_COMPILER_URL="$stub" PDLANG_COMPILER_MAX_BODY="$max_body" \
  exec node bin/www
) > "$out/api.log" 2>&1 &
pids="$pids $!"

node test/preview-frontdoor.js "$site_port" "$api_port" "$idp_port" --dist "$out/dist" > "$out/frontdoor.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$site/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$idp/.well-known/openid-configuration" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$stub/__last" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$out/api.log" "$out/idp.log" "$out/stub.log" "$out/frontdoor.log"
    echo "75-compile-proxy: the API, provider, stub or front door did not come up" >&2
    exit 1
  fi
  sleep 1
done

echo "== flow"
SITE_URL="$site" IDP_URL="$idp" STUB_URL="$stub" MAX_BODY="$max_body" \
  node test/compile-proxy/flow.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
if [ "$status" -ne 0 ]; then
  echo "--- api.log (tail)"; tail -n 40 "$out/api.log"
  echo "75-compile-proxy: the flow failed" >&2
  exit 1
fi
echo "75-compile-proxy: ok"
