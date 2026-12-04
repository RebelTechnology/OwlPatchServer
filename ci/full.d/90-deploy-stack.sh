#!/bin/sh
# end to end: the production stack (deploy/docker-compose.yml) brought up from nothing under a
# session-named compose project, on a free 127.0.0.1 port, with the mock OIDC provider added
# (deploy/docker-compose.oidc-mock.yml). Checks what nginx promises (the SPA, the fallback to index.html for deep
# links, 404 for missing assets, /api reachable, the 301 from /patch-library/..., security headers, audio and theme
# files, the 300 s time-outs), what compose promises (only web publishes a port; mongo and the compiler sit on the
# internal network alone, the compiler with init and not as root), and the user flow through the one port: sign in
# against the mock provider and compile a C++ patch with the real compiler container (test/deploy-flow.js).
# Removes the containers, networks, images it built and its data directory, also on failure. Slow (images, a
# compile): full gate only. Needs docker, node, python3 and curl.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
for tool in docker node python3 curl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "90-deploy-stack: $tool not found" >&2; exit 1; }
done

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-dep
out=build/deploy-stack
env_file=$root/$out/env
compose="deploy/compose.sh --env-file $env_file -f deploy/docker-compose.yml -f deploy/docker-compose.oidc-mock.yml"

teardown() {
  if [ -f "$env_file" ]; then
    $compose down -v --remove-orphans --timeout 5 >/dev/null 2>&1
    docker rmi -f "$name-web:latest" "$name-api:latest" >/dev/null 2>&1
  fi
  rm -rf "$out/data" "$env_file"
}
trap teardown EXIT
trap 'exit 130' INT TERM

rm -rf "$out"
mkdir -p "$out/downloads" || exit 2
fail() { echo "90-deploy-stack: $*" >&2; exit 1; }

port=$(python3 -c '
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])
') || exit 2
base="http://127.0.0.1:$port"

echo "== make-env.sh"
COMPOSE_PROJECT_NAME=$name WEB_PORT=$port DATA_DIR=$root/$out/data \
  OIDC_WORDPRESS_ISSUER=http://127.0.0.1:4010 OIDC_WORDPRESS_CLIENT_ID=deploy-test \
  OIDC_WORDPRESS_CLIENT_SECRET=$(python3 -c 'import secrets; print(secrets.token_hex(16))') \
  deploy/make-env.sh "$env_file" || exit 1
if git check-ignore -q deploy/.env; then :; else fail "deploy/.env is not gitignored"; fi
if [ -n "$(git ls-files deploy | grep '\.env$')" ]; then fail "an env file is committed"; fi

echo "== compose up (build, then wait for healthy)"
$compose up -d --build --wait --wait-timeout 600 > "$out/up.log" 2>&1 || {
  tail -n 40 "$out/up.log"; $compose logs --tail 20 > "$out/logs.txt" 2>&1; tail -n 60 "$out/logs.txt"
  fail "compose up failed"
}
$compose ps --format '{{.Service}} {{.State}} {{.Health}}'

# get <path> [curl args]: headers to $out/h, body to $out/b. Prints the status code.
get() {
  p=$1; shift
  curl -sS -m 30 -o "$out/b" -D "$out/h" -w '%{http_code}' "$@" "$base$p"
}
header() { grep -i "^$1:" "$out/h" | head -n 1 | tr -d '\r' | cut -d' ' -f2-; }
expect() { # expect <what> <got> <want>
  [ "$2" = "$3" ] || fail "$1: got '$2', expected '$3'"
  echo "ok: $1"
}

echo "== the SPA"
expect "GET /" "$(get /)" 200
grep -q "OWL Patch Library" "$out/b" || fail "GET / is not the SPA's index.html"
cp "$out/b" "$out/index.html"
expect "index.html is not cached" "$(header cache-control)" "no-cache"
for deep in /patch/some-patch /patches/popular /create-patch /device /login; do
  expect "deep link $deep" "$(get "$deep")" 200
  cmp -s "$out/b" "$out/index.html" || fail "deep link $deep is not index.html"
done
expect "a missing asset is 404, not index.html" "$(get /assets/nothing-here.js)" 404
expect "a missing theme file is 404" "$(get /site/nothing-here.css)" 404
asset=$(sed -n 's|.*src="\(/assets/[^"]*\.js\)".*|\1|p' "$out/index.html" | head -n 1)
[ -n "$asset" ] || fail "index.html names no script under /assets/"
expect "the built script $asset" "$(get "$asset")" 200
case "$(header cache-control)" in *immutable*) echo "ok: built files are cached for good";; *) fail "$asset: Cache-Control is '$(header cache-control)'";; esac

echo "== theme and audio files"
expect "theme css" "$(get /site/shopkeeper/css/styles.css)" 200
case "$(header content-type)" in text/css*) ;; *) fail "theme css has type $(header content-type)";; esac
expect "audio" "$(get /audio/synth-lead.wav)" 200
case "$(header content-type)" in audio/x-wav*|audio/wav*) ;; *) fail "audio has type $(header content-type)";; esac
expect "audio Range request" "$(get /audio/synth-lead.wav -H 'Range: bytes=0-99')" 206
expect "the logo" "$(get /site/logo.png)" 200

echo "== /api"
expect "GET /api/patches" "$(get /api/patches)" 200
grep -q '"success":true' "$out/b" || fail "GET /api/patches: $(head -c 200 "$out/b")"
expect "GET /api/me, signed out" "$(get /api/me)" 200
expect "an unknown /api path is the API's 404" "$(get /api/nothing-here)" 404
grep -qi "<html" "$out/b" && fail "/api/nothing-here answered an HTML page (nginx's or the SPA's)"
expect "a write without X-Requested-With is refused by the API" "$(get /api/logout -X POST)" 403

echo "== /patch-library redirects"
redirect() { # redirect <from> <to>
  expect "301 $1" "$(get "$1")" 301
  expect "  -> $2" "$(header location)" "$2"
}
redirect /patch-library /
redirect /patch-library/ /
redirect /patch-library/patch/my-patch /patch/my-patch
redirect "/patch-library/patches/popular?x=1&y=2" "/patches/popular?x=1&y=2"
redirect /patch-library/create-patch /create-patch

echo "== security headers"
for p in / /api/patches /assets/nothing-here.js /patch-library/x /audio/synth-lead.wav; do
  get "$p" > /dev/null
  for want in "x-content-type-options:nosniff" "x-frame-options:SAMEORIGIN" "referrer-policy:strict-origin-when-cross-origin"; do
    got=$(header "${want%%:*}")
    [ "$got" = "${want#*:}" ] || fail "$p: ${want%%:*} is '$got'"
  done
  header content-security-policy | grep -q "frame-ancestors 'self'" || fail "$p: no Content-Security-Policy"
  header strict-transport-security | grep -q "max-age=" || fail "$p: no Strict-Transport-Security"
  header server | grep -q '[0-9]\.[0-9]' && fail "$p: the Server header names a version"
done
echo "ok: security headers on /, /api, assets, redirects and audio"

echo "== nginx time-outs (compile time-out 180 s)"
dump=$(docker exec "$name-web" nginx -T 2>/dev/null) || fail "nginx -T failed"
for directive in proxy_read_timeout proxy_send_timeout; do
  echo "$dump" | grep -q "$directive 300s;" || fail "$directive is not 300s"
done
echo "ok: proxy_read_timeout and proxy_send_timeout 300s"

echo "== published ports"
for svc in api mongo compiler oidc; do
  ports=$(docker port "$name-$svc" 2>/dev/null)
  [ -z "$ports" ] || fail "$name-$svc publishes $ports"
  echo "ok: $svc publishes nothing"
done
web_ports=$(docker port "$name-web")
[ "$web_ports" = "8080/tcp -> 127.0.0.1:$port" ] || fail "web publishes '$web_ports'"
echo "ok: web publishes only $web_ports"
others=$(docker ps --filter "label=com.docker.compose.project=$name" --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:|\[::\]:')
[ -z "$others" ] || fail "something is published beyond 127.0.0.1: $others"

echo "== networks and isolation"
nets() { docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$name-$1"; }
expect "mongo is on the backend network only" "$(nets mongo)" "${name}_backend "
expect "compiler is on the backend network only" "$(nets compiler)" "${name}_backend "
expect "web is on the frontend network only" "$(nets web)" "${name}_frontend "
expect "the backend network is internal" "$(docker network inspect --format '{{.Internal}}' "${name}_backend")" true
expect "compiler runs with init" "$(docker inspect --format '{{.HostConfig.Init}}' "$name-compiler")" true
expect "compiler runs as uid 10001" "$(docker exec "$name-compiler" id -u)" 10001
expect "compiler has no capabilities" "$(docker inspect --format '{{.HostConfig.CapDrop}}' "$name-compiler")" "[ALL]"
expect "mongo does not run as root" "$(docker exec "$name-mongo" id -u | grep -vx 0)" "$(docker exec "$name-mongo" id -u)"
expect "api does not run as root" "$(docker exec "$name-api" id -u | grep -vx 0)" "$(docker exec "$name-api" id -u)"
# The compiler has no way out: its own network is internal, so a connection to a public address fails at once.
if docker exec "$name-compiler" node -e '
const s = require("net").connect({ host: "1.1.1.1", port: 443, timeout: 4000 });
s.on("connect", () => process.exit(0)); s.on("error", () => process.exit(1)); s.on("timeout", () => process.exit(1));'; then
  fail "the compiler reached 1.1.1.1:443"
fi
echo "ok: the compiler cannot reach the internet"
docker exec "$name-api" sh -c 'command -v php' > /dev/null 2>&1 && fail "the API image has PHP"
docker exec "$name-api" sh -c 'command -v make arm-none-eabi-gcc emcc' > /dev/null 2>&1 && fail "the API image has a toolchain"
echo "ok: the API image has no PHP and no toolchain"

echo "== sign in (mock provider) and compile a C++ patch through the stack"
BASE_URL=$base OIDC_CONTAINER=$name-oidc FIXTURE_DIR=$root/compiler/test/fixtures/Gain \
  SYX_CHECK=$root/compiler/test/syx.js OUT_DIR=$root/$out/downloads \
  node test/deploy-flow.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
if [ "$status" -ne 0 ]; then
  $compose logs --tail 30 api compiler oidc web 2>&1 | tail -n 100
  fail "the sign-in and build flow failed"
fi
node compiler/test/webjs.js "$out/downloads/patch.min.js" Gain Gain || exit 1

echo "== compiler left nothing behind"
jobs=$(docker exec "$name-compiler" sh -c 'ls /jobs | wc -l')
expect "no job directory left in /jobs" "$jobs" 0

echo "90-deploy-stack: ok"
