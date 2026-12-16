#!/bin/sh
# A saved composition built end to end through the library: the real API (node, bin/www) on a throwaway Mongo and the
# real compiler container (opl-compiler, --network none, reached through api/test/int/exec-bridge.js) as in
# 79-composition-api.sh. api/test/int/composition-int.js uploads two C++ fx as library patches, saves a series
# composition of them (composition/test/fixtures/descriptors/clip-lowpass.json), builds it with
# POST /compositions/:id/build, and checks the stored .syx, that the web build runs, that the built patch is a
# patch of the user's (GET /patch/:id, GET /builds/:id), and that a box whose patch has no source is refused,
# naming the box. One compiler container, removed after. Skips, with a message, only when docker is missing.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
command -v docker >/dev/null 2>&1 || { echo "79-composition-api: SKIPPED, docker not found"; exit 0; }
command -v node >/dev/null 2>&1 || { echo "79-composition-api: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "79-composition-api: python3 not found" >&2; exit 1; }
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) || exit 1

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-compapi
out=build/composition-api
rm -rf "$out"
mkdir -p "$out/uploads" "$out/build" "$out/build-js" "$out/build-c" "$out/downloads" || exit 2
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" "$name-compiler" >/dev/null 2>&1
  rm -rf "$out/uploads"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(3)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 bridge_port=$3

echo "== compiler image"
image=$(compiler/build.sh 2> "$out/image.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$out/image.log"; echo "79-composition-api: compiler image build failed" >&2; exit 1; }
echo "$image"

echo "== $name-compiler (no network)"
docker rm -f "$name-compiler" >/dev/null 2>&1
docker run -d --name "$name-compiler" --network none \
  --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
  -v "$root/compiler/test:/check:ro" \
  "$image" > "$out/compiler.id" 2>&1 || { cat "$out/compiler.id"; echo "79-composition-api: could not start the compiler" >&2; exit 1; }
if ! docker exec "$name-compiler" node /check/post.js health > "$out/health.out" 2>&1; then
  cat "$out/health.out"; docker logs "$name-compiler" 2>&1 | tail -n 20
  echo "79-composition-api: the compiler did not start" >&2; exit 1
fi
cat "$out/health.out"
timeout_s=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).timeoutS)' "$out/health.out") || exit 1

echo "== $name-mongo on 127.0.0.1:$mongo_port"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$out/mongo.id" 2>&1 || { cat "$out/mongo.id"; echo "79-composition-api: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "79-composition-api: mongo did not come up" >&2; exit 1; }
  sleep 1
done

echo "== bridge 127.0.0.1:$bridge_port, API 127.0.0.1:$api_port"
node api/test/int/exec-bridge.js "$name-compiler" "$bridge_port" > "$out/bridge.log" 2>&1 &
pids="$pids $!"

secret="composition-api-session-secret-0123456789"
(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="mongodb://127.0.0.1:$mongo_port/owl_compapi" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="http://127.0.0.1:$api_port" SESSION_SECRET="$secret" \
  UPLOAD_PATH="$root/$out/uploads" \
  SYSEX_PATH="$root/$out/build" JS_PATH="$root/$out/build-js" C_PATH="$root/$out/build-c" \
  COMPOSITION_ENABLED=1 COMPILER_URL="http://127.0.0.1:$bridge_port" COMPILE_TIMEOUT="$timeout_s" \
  exec node bin/www
) > "$out/api.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$api_port/patches" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$out/api.log" "$out/bridge.log"
    echo "79-composition-api: the API did not come up" >&2
    exit 1
  fi
  sleep 1
done

API_URL="http://127.0.0.1:$api_port" MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_compapi" SESSION_SECRET="$secret" \
  API_DIR="$root/api" FIXTURE_DIR="$root/composition/test/fixtures" SYX_CHECK="$root/compiler/test/syx.js" \
  OUT_DIR="$root/$out/downloads" node api/test/int/composition-int.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
if [ "$status" -ne 0 ]; then
  echo "--- api.log (tail)"; tail -n 40 "$out/api.log"
  echo "--- bridge.log (tail)"; tail -n 20 "$out/bridge.log"
  echo "79-composition-api: the composition flow failed" >&2
  exit 1
fi
node compiler/test/syx.js "$out/downloads/composition.syx" 1024 || exit 1
node compiler/test/webjs.js "$out/downloads/composition.js" "Gain_chain" || exit 1
echo "79-composition-api: ok"
