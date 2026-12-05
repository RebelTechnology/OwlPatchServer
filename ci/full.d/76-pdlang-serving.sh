#!/bin/sh
# end to end: /pdlang/, the in-browser compiler's files (docs/pd-editor-run.md 2.2), as the web layers serve them:
# nginx (deploy/nginx/default.conf and security-headers.conf) twice, in the web image's nginx base (the FROM line of
# deploy/web.Dockerfile, an nginx without the brotli module) and in the web image's `nginx` stage (that base with
# ngx_brotli's static module and deploy/nginx/pdlang-brotli-*.conf, built here with docker build --target nginx),
# and the Node front door (test/preview-frontdoor.js, used by owlps-local and the preview; no brotli).
# All three serve a stub dist written here (an index.html, /pdlang/version.json and a few bytes as
# /pdlang/<40 hex>/pdlang.{wasm,js}; never the real 26 MB artefact). curl checks status, Content-Type and
# Cache-Control of version.json (200, no-store), pdlang.wasm (200, application/wasm, immutable), pdlang.js
# (200, text/javascript, immutable), and that a missing hex directory, another file in a hex directory and any
# other /pdlang/ path are 404 with no-store and are not the SPA's index.html; every one of these answers carries the
# headers of security-headers.conf with the same values. A commit directory holding pdlang.wasm.gz only (the manual
# install of D37, docs/install.md) serves pdlang.wasm as the .gz bytes with Content-Encoding: gzip and
# Content-Type: application/wasm to a client that sends Accept-Encoding: gzip (or gzip and br: no .br, so gzip on
# the brotli nginx too), unpacked without Content-Encoding to one that sends none or br only, and the .gz's own URL
# is a 404. A commit directory holding pdlang.wasm.gz and pdlang.wasm.br (docs/install.md, "Brotli"): the brotli
# nginx sends the .br with Content-Encoding: br to a client that accepts br, the .gz to one that accepts gzip only
# and the unpacked file to one that sends none; the other two layers answer as for the .gz alone. Every compressed
# answer has Vary: Accept-Encoding, and its body decompresses (node's zlib) to the original; the .br's own URL and
# the brotli nginx's internal /pdlang-br/ are 404. nginx -t runs first on both images. The nginx containers get
# their files with docker cp (the repo may not be readable by nginx's uid as a bind mount) and publish on 127.0.0.1
# only; the front door binds 127.0.0.1. Full gate only (builds an image, starts containers). Needs docker, node,
# curl and python3.
set -u
cd "$(dirname "$0")/../.." || exit 2
for tool in docker node curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "76-pdlang-serving: $tool not found" >&2; exit 1; }
done

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-pdlang
out=build/pdlang-serving
image=$(sed -n 's/^FROM \(nginx[^ ]*\).*/\1/p' deploy/web.Dockerfile | head -n 1)
[ -n "$image" ] || { echo "76-pdlang-serving: no nginx FROM line in deploy/web.Dockerfile" >&2; exit 2; }
brimage="$name-nginx-brotli:check"
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-nginx" "$name-nginx-t" "$name-nginx-br" "$name-nginx-br-t" >/dev/null 2>&1
  docker image rm "$brimage" >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 130' INT TERM
fail() { echo "76-pdlang-serving: $*" >&2; exit 1; }

rm -rf "$out"
commit=0123456789abcdef0123456789abcdef01234567
missing=fedcba9876543210fedcba9876543210fedcba98
gzcommit=89abcdef0123456789abcdef0123456789abcdef
brcommit=456789abcdef0123456789abcdef0123456789ab
mkdir -p "$out/dist/pdlang/$commit" "$out/dist/pdlang/$gzcommit" "$out/dist/pdlang/$brcommit" "$out/plain" || exit 2
echo '<!doctype html><title>pdlang serving check</title>' > "$out/dist/index.html" || exit 2
printf '{"commit":"%s"}\n' "$commit" > "$out/dist/pdlang/version.json" || exit 2
printf '\000asm\001\000\000\000' > "$out/dist/pdlang/$commit/pdlang.wasm" || exit 2
echo 'export default function pdlang() {}' > "$out/dist/pdlang/$commit/pdlang.js" || exit 2
echo 'not served' > "$out/dist/pdlang/$commit/notes.txt" || exit 2
# The installed form: pdlang.wasm.gz (no pdlang.wasm) and pdlang.js. A few kB, so that gzip is worth it.
python3 -c 'import sys; sys.stdout.buffer.write(b"\0asm\1\0\0\0" + bytes(range(256)) * 16)' > "$out/plain/pdlang.wasm" || exit 2
gzip -9 -n -c "$out/plain/pdlang.wasm" > "$out/dist/pdlang/$gzcommit/pdlang.wasm.gz" || exit 2
cp "$out/dist/pdlang/$commit/pdlang.js" "$out/dist/pdlang/$gzcommit/pdlang.js" || exit 2
# With brotli: the same .gz and a .br of the same file (quality 11, as scripts/pdlang-for-owlps.sh writes it).
cp "$out/dist/pdlang/$gzcommit/pdlang.wasm.gz" "$out/dist/pdlang/$gzcommit/pdlang.js" "$out/dist/pdlang/$brcommit/" || exit 2
node -e '
const fs = require("fs"), zlib = require("zlib");
const [ src, dst ] = process.argv.slice(1);
fs.writeFileSync(dst, zlib.brotliCompressSync(fs.readFileSync(src), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }));
' "$out/plain/pdlang.wasm" "$out/dist/pdlang/$brcommit/pdlang.wasm.br" || exit 2

echo "== docker build --target nginx (deploy/web.Dockerfile: $image with the brotli static module)"
docker build -q --target nginx -t "$brimage" -f deploy/web.Dockerfile . > "$out/brotli-build.log" 2>&1 \
  || { tail -n 30 "$out/brotli-build.log"; fail "could not build the nginx stage of deploy/web.Dockerfile"; }
echo "ok: $brimage"

ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(3)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
nginx_port=$1 door_port=$2 br_port=$3

# The containers get the config and the dist where web.Dockerfile puts them. api resolves to the container itself:
# nginx needs the upstream's name at start, and no /api request is made here. The brotli image has its
# pdlang-brotli-*.conf from the build; the plain one gets none, as an nginx without the module.
mkdir -p "$out/owl" && cp deploy/nginx/security-headers.conf "$out/owl/" || exit 2
put_conf() { # put_conf <container>
  docker cp "$out/owl/." "$1:/etc/nginx/owl/" > /dev/null || fail "could not copy security-headers.conf"
  docker cp deploy/nginx/default.conf "$1:/etc/nginx/conf.d/default.conf" > /dev/null || fail "could not copy default.conf"
}

nginx_t() { # nginx_t <container> <image>
  echo "== nginx -t ($2)"
  docker rm -f "$1" >/dev/null 2>&1
  docker create --name "$1" --add-host api:127.0.0.1 "$2" nginx -t > "$out/$1.id" 2>&1 \
    || { cat "$out/$1.id"; fail "could not create the nginx -t container of $2"; }
  put_conf "$1"
  docker start -a "$1" > "$out/$1.log" 2>&1 || { cat "$out/$1.log"; fail "nginx -t failed on $2"; }
  grep -q 'test is successful' "$out/$1.log" || { cat "$out/$1.log"; fail "nginx -t did not succeed on $2"; }
  echo "ok: nginx -t ($2)"
}
nginx_t "$name-nginx-t" "$image"
nginx_t "$name-nginx-br-t" "$brimage"
docker run --rm --entrypoint sh "$image" -c 'ls /etc/nginx/owl/pdlang-brotli-* /usr/lib/nginx/modules/*brotli*' > /dev/null 2>&1 \
  && fail "$image already has brotli: the no-module case is not checked"

nginx_run() { # nginx_run <container> <image> <port>
  echo "== nginx ($2) on 127.0.0.1:$3"
  docker rm -f "$1" >/dev/null 2>&1
  docker create --name "$1" --add-host api:127.0.0.1 -p "127.0.0.1:$3:8080" "$2" > "$out/$1.id" 2>&1 \
    || { cat "$out/$1.id"; fail "could not create the nginx container of $2"; }
  put_conf "$1"
  docker cp "$out/dist/." "$1:/usr/share/nginx/html/" > /dev/null || fail "could not copy the stub dist"
  docker start "$1" > /dev/null || fail "could not start nginx ($2)"
}
nginx_run "$name-nginx" "$image" "$nginx_port"
nginx_run "$name-nginx-br" "$brimage" "$br_port"

echo "== front door on 127.0.0.1:$door_port"
# The API and provider ports are never used here: no /api or /oidc request is made.
node test/preview-frontdoor.js "$door_port" 9 9 --dist "$out/dist" > "$out/frontdoor.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$nginx_port/healthz" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$br_port/healthz" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$door_port/" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    docker logs --tail 20 "$name-nginx"; docker logs --tail 20 "$name-nginx-br"; tail -n 20 "$out/frontdoor.log"
    fail "nginx or the front door did not come up"
  fi
  sleep 1
done

# The headers security-headers.conf promises, as "Name: value" lines.
sed -n 's/^add_header \([A-Za-z-]*\) "\(.*\)" always;$/\1: \2/p' deploy/nginx/security-headers.conf > "$out/security-headers"
[ "$(wc -l < "$out/security-headers")" -ge 5 ] || fail "could not read the headers of security-headers.conf"

get() { # get <base> <path> [curl args]: headers to $out/h, body to $out/b (as sent: never decoded); prints the status
  g_base=$1 g_path=$2
  shift 2
  curl -sS -m 10 -o "$out/b" -D "$out/h" -w '%{http_code}' "$@" "$g_base$g_path"
}
header() { grep -i "^$1:" "$out/h" | head -n 1 | tr -d '\r' | cut -d' ' -f2-; }
expect() { # expect <what> <got> <want>
  [ "$2" = "$3" ] || fail "$1: got '$2', expected '$3'"
}
secure() { # secure <what>: every header of security-headers.conf, with its value
  while IFS= read -r line; do
    expect "$1: ${line%%:*}" "$(header "${line%%:*}")" "${line#*: }"
  done < "$out/security-headers"
}
found() { # found <what> <base> <path> <type> <cache-control> <file in dist>
  expect "$1 status" "$(get "$2" "$3")" 200
  expect "$1 Content-Type" "$(header content-type)" "$4"
  expect "$1 Cache-Control" "$(header cache-control)" "$5"
  cmp -s "$out/b" "$out/dist/$6" || fail "$1: the body is not $6"
  secure "$1"
  echo "ok: $1"
}
missing() { # missing <what> <base> <path>
  expect "$1 status" "$(get "$2" "$3")" 404
  expect "$1 Cache-Control" "$(header cache-control)" "no-store"
  cmp -s "$out/b" "$out/dist/index.html" && fail "$1: the body is the SPA's index.html"
  secure "$1"
  echo "ok: $1"
}
# encoded <what> <base> <path> <accept-encoding or ""> <encoding or ""> <file in dist the body is, for an encoding>:
# 200, application/wasm, immutable, the security headers, Vary: Accept-Encoding, that Content-Encoding (none for
# ""), and a body that is the given file and decodes to the original pdlang.wasm (is it, for no encoding).
encoded() {
  if [ -n "$4" ]; then
    e_status=$(get "$2" "$3" -H "Accept-Encoding: $4")
  else
    e_status=$(get "$2" "$3")
  fi
  expect "$1 status" "$e_status" 200
  expect "$1 Content-Type" "$(header content-type)" application/wasm
  expect "$1 Content-Encoding" "$(header content-encoding)" "$5"
  expect "$1 Vary" "$(header vary)" Accept-Encoding
  expect "$1 Cache-Control" "$(header cache-control)" "$immutable"
  if [ -n "$5" ]; then
    cmp -s "$out/b" "$out/dist/$6" || fail "$1: the body is not $6"
  fi
  node -e '
const fs = require("fs"), zlib = require("zlib");
const [ body, enc, plain ] = process.argv.slice(1);
const raw = fs.readFileSync(body);
const decoded = enc === "br" ? zlib.brotliDecompressSync(raw) : enc === "gzip" ? zlib.gunzipSync(raw) : raw;
process.exit(decoded.equals(fs.readFileSync(plain)) ? 0 : 1);
' "$out/b" "$5" "$out/plain/pdlang.wasm" || fail "$1: the body does not decode ($5) to the original pdlang.wasm"
  secure "$1"
  echo "ok: $1"
}

immutable='public, max-age=31536000, immutable'
for layer in nginx nginx-brotli frontdoor; do
  case $layer in
    nginx) base="http://127.0.0.1:$nginx_port" ;;
    nginx-brotli) base="http://127.0.0.1:$br_port" ;;
    frontdoor) base="http://127.0.0.1:$door_port" ;;
  esac
  echo "== $layer"
  # version.json is application/json (nginx's mime.types; the front door's TYPES).
  found "$layer version.json" "$base" /pdlang/version.json application/json no-store pdlang/version.json
  found "$layer pdlang.wasm" "$base" "/pdlang/$commit/pdlang.wasm" application/wasm "$immutable" "pdlang/$commit/pdlang.wasm"
  found "$layer pdlang.js" "$base" "/pdlang/$commit/pdlang.js" text/javascript "$immutable" "pdlang/$commit/pdlang.js"
  missing "$layer missing hex directory" "$base" "/pdlang/$missing/pdlang.wasm"
  missing "$layer other file in a hex directory" "$base" "/pdlang/$commit/notes.txt"
  missing "$layer /pdlang/other" "$base" /pdlang/other
  missing "$layer /pdlang/" "$base" /pdlang/
  missing "$layer short hex directory" "$base" /pdlang/0123456789abcdef/pdlang.wasm
  # The manual install: pdlang.wasm.gz only. A browser over HTTPS sends gzip and br; with no .br that is gzip.
  gz="pdlang/$gzcommit/pdlang.wasm.gz"
  encoded "$layer pdlang.wasm.gz, Accept-Encoding: gzip" "$base" "/pdlang/$gzcommit/pdlang.wasm" gzip gzip "$gz"
  encoded "$layer pdlang.wasm.gz, Accept-Encoding: gzip, deflate, br" "$base" "/pdlang/$gzcommit/pdlang.wasm" 'gzip, deflate, br' gzip "$gz"
  encoded "$layer pdlang.wasm.gz, Accept-Encoding: br" "$base" "/pdlang/$gzcommit/pdlang.wasm" br "" ""
  encoded "$layer pdlang.wasm.gz, no Accept-Encoding" "$base" "/pdlang/$gzcommit/pdlang.wasm" "" "" ""
  found "$layer pdlang.js beside pdlang.wasm.gz" "$base" "/pdlang/$gzcommit/pdlang.js" text/javascript "$immutable" "pdlang/$gzcommit/pdlang.js"
  missing "$layer the .gz's own URL" "$base" "/pdlang/$gzcommit/pdlang.wasm.gz"
  # pdlang.wasm.gz and pdlang.wasm.br: the .br on the brotli nginx to a client that accepts br; else as above.
  gz="pdlang/$brcommit/pdlang.wasm.gz" br="pdlang/$brcommit/pdlang.wasm.br"
  if [ "$layer" = nginx-brotli ]; then
    encoded "$layer pdlang.wasm.br, Accept-Encoding: gzip, deflate, br" "$base" "/pdlang/$brcommit/pdlang.wasm" 'gzip, deflate, br' br "$br"
    encoded "$layer pdlang.wasm.br, Accept-Encoding: br" "$base" "/pdlang/$brcommit/pdlang.wasm" br br "$br"
    missing "$layer the internal /pdlang-br/ location" "$base" "/pdlang-br/$brcommit/pdlang.wasm"
  else
    encoded "$layer pdlang.wasm.br, Accept-Encoding: gzip, deflate, br (no module: gzip)" "$base" "/pdlang/$brcommit/pdlang.wasm" 'gzip, deflate, br' gzip "$gz"
    encoded "$layer pdlang.wasm.br, Accept-Encoding: br (no module: unpacked)" "$base" "/pdlang/$brcommit/pdlang.wasm" br "" ""
  fi
  encoded "$layer pdlang.wasm.br, Accept-Encoding: gzip" "$base" "/pdlang/$brcommit/pdlang.wasm" gzip gzip "$gz"
  encoded "$layer pdlang.wasm.br, no Accept-Encoding" "$base" "/pdlang/$brcommit/pdlang.wasm" "" "" ""
  found "$layer pdlang.js beside pdlang.wasm.br" "$base" "/pdlang/$brcommit/pdlang.js" text/javascript "$immutable" "pdlang/$brcommit/pdlang.js"
  missing "$layer the .br's own URL" "$base" "/pdlang/$brcommit/pdlang.wasm.br"
  # The SPA fallback outside /pdlang/ is unchanged.
  expect "$layer deep link" "$(get "$base" /patch/some-patch)" 200
  cmp -s "$out/b" "$out/dist/index.html" || fail "$layer: a deep link is not index.html"
  echo "ok: $layer deep link is still index.html"
done
echo "76-pdlang-serving: ok"
