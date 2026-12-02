#!/bin/sh
# end to end: the editor's object help, as the web image's nginx serves the built SPA (docs/pd-editor-route.md,
# "Object help"). @pd-editor/pd-help is lazy (D12): the built SPA (spa/dist, made by ci/quick.d/10-spa-build.sh, built
# here when missing) holds one chunk per help patch and one for the card data (`reference-<hash>.js`), all under
# /assets/, loaded from the SPA's own origin. pd-help's `data/help-names.tsv` is a build input of that package and is
# not part of the SPA. This check starts the web image's nginx base (the FROM line of deploy/web.Dockerfile) with
# deploy/nginx/default.conf and the real dist and checks, for the reference chunk and one help patch chunk found in
# dist/assets: 200 with a JavaScript Content-Type, Cache-Control immutable and the security headers; gzip on the fly
# for a client that sends Accept-Encoding: gzip (Content-Encoding: gzip, Vary: Accept-Encoding, a body that
# decompresses to the file) and the file as it is for one that sends none; a missing chunk is a 404, not the SPA's
# index.html. Brotli: the web image's nginx has ngx_brotli's static module only (for pdlang.wasm.br), which needs a
# file compressed in advance; the chunks are small text (the reference is about 100 kB, 21 kB gzipped), so
# they get gzip only, as every /assets/ file does. Full gate only (starts a container). Needs docker, curl, node, python3.
set -u
cd "$(dirname "$0")/../.." || exit 2
for tool in docker node curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "78-help-serving: $tool not found" >&2; exit 1; }
done

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-help
out=build/help-serving
image=$(sed -n 's/^FROM \(nginx[^ ]*\).*/\1/p' deploy/web.Dockerfile | head -n 1)
[ -n "$image" ] || { echo "78-help-serving: no nginx FROM line in deploy/web.Dockerfile" >&2; exit 2; }

cleanup() { docker rm -f "$name-nginx" >/dev/null 2>&1; }
trap cleanup EXIT
trap 'exit 130' INT TERM
fail() { echo "78-help-serving: $*" >&2; exit 1; }

if ! ls spa/dist/assets/reference-*.js >/dev/null 2>&1; then
  echo "== building the SPA (spa/dist has no reference chunk)"
  (cd spa && npm ci --no-audit --no-fund --prefer-offline && npm run build) > /dev/null 2>&1 || fail "the SPA did not build"
fi
ref=$(cd spa/dist/assets && ls reference-*.js | grep -v '\.map$' | head -n 1)
help=$(cd spa/dist/assets && ls osc~-help.pd-*.js 2>/dev/null | grep -v '\.map$' | head -n 1)
[ -n "$ref" ] || fail "no reference chunk in spa/dist/assets (is @pd-editor/pd-help vendored?)"
[ -n "$help" ] || fail "no osc~ help chunk in spa/dist/assets"
n=$(cd spa/dist/assets && ls ./*-help.pd-*.js | grep -vc '\.map$')
[ "$n" -ge 100 ] || fail "only $n help patch chunks in spa/dist/assets"
echo "ok: $n help chunks, $ref, $help"

rm -rf "$out"
mkdir -p "$out/owl" || exit 2
cp deploy/nginx/security-headers.conf "$out/owl/" || exit 2
port=$(python3 -c '
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])') || exit 2

docker rm -f "$name-nginx" >/dev/null 2>&1
docker create --name "$name-nginx" --add-host api:127.0.0.1 -p "127.0.0.1:$port:8080" "$image" > "$out/id" 2>&1 \
  || { cat "$out/id"; fail "could not create the nginx container"; }
docker cp "$out/owl/." "$name-nginx:/etc/nginx/owl/" > /dev/null || fail "could not copy security-headers.conf"
docker cp deploy/nginx/default.conf "$name-nginx:/etc/nginx/conf.d/default.conf" > /dev/null || fail "could not copy default.conf"
docker cp spa/dist/. "$name-nginx:/usr/share/nginx/html/" > /dev/null || fail "could not copy the dist"
docker start "$name-nginx" > /dev/null || fail "could not start nginx"
base="http://127.0.0.1:$port"
i=0
until curl -fsS -m 3 -o /dev/null "$base/healthz" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || { docker logs --tail 20 "$name-nginx"; fail "nginx did not come up"; }
  sleep 1
done

sed -n 's/^add_header \([A-Za-z-]*\) "\(.*\)" always;$/\1: \2/p' deploy/nginx/security-headers.conf > "$out/security-headers"
[ "$(wc -l < "$out/security-headers")" -ge 5 ] || fail "could not read the headers of security-headers.conf"

get() { # get <path> [curl args]: headers to $out/h, body as sent to $out/b; prints the status
  g_path=$1
  shift
  curl -sS -m 10 -o "$out/b" -D "$out/h" -w '%{http_code}' "$@" "$base$g_path"
}
header() { grep -i "^$1:" "$out/h" | head -n 1 | tr -d '\r' | cut -d' ' -f2-; }
expect() { [ "$2" = "$3" ] || fail "$1: got '$2', expected '$3'"; }
secure() {
  while IFS= read -r line; do
    expect "$1: ${line%%:*}" "$(header "${line%%:*}")" "${line#*: }"
  done < "$out/security-headers"
}

for file in "$ref" "$help"; do
  want="spa/dist/assets/$file"
  # Percent-encode the way a browser does (the `~` is unreserved and goes as it is).
  url="/assets/$file"
  expect "$file (gzip) status" "$(get "$url" -H 'Accept-Encoding: gzip')" 200
  case "$(header content-type)" in
    text/javascript*|application/javascript*) ;;
    *) fail "$file: Content-Type '$(header content-type)' is not JavaScript" ;;
  esac
  expect "$file Cache-Control" "$(header cache-control)" "public, max-age=31536000, immutable"
  expect "$file Content-Encoding" "$(header content-encoding)" gzip
  header vary | grep -qi 'accept-encoding' || fail "$file: no Vary: Accept-Encoding"
  secure "$file"
  node -e '
const fs = require("fs"), zlib = require("zlib");
const [ got, want ] = process.argv.slice(1);
if (!zlib.gunzipSync(fs.readFileSync(got)).equals(fs.readFileSync(want))) process.exit(1);
' "$out/b" "$want" || fail "$file: the gzip body does not decompress to the built file"
  expect "$file (identity) status" "$(get "$url" -H 'Accept-Encoding: identity')" 200
  expect "$file (identity) Content-Encoding" "$(header content-encoding)" ""
  cmp -s "$out/b" "$want" || fail "$file: the identity body is not the built file"
  echo "ok: $file"
done

# A chunk that does not exist is a 404 with no body of the SPA's, so a failed lazy import fails and the editor says so.
expect "missing chunk status" "$(get /assets/nothing-help.pd-00000000.js)" 404
grep -qi '<!doctype html' "$out/b" && fail "a missing chunk answered the SPA's index.html"
echo "78-help-serving ok"
