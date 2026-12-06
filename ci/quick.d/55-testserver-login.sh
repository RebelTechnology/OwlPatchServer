#!/bin/sh
# The test server's sign-in through the tunnel (issue97), offline, with the tunnel stubbed: the provider's public
# issuer and authorize URL against its loopback token endpoint and the choice of test users
# (test/testserver-login-check.js); test/testserver-app.sh given a public base makes it the API's PUBLIC_BASE_URL and
# the provider's base while the API's issuer (where it discovers the provider) stays on loopback; bin/testserver's
# own part (the tunnel's URL becomes the public base) is in 52-testserver.sh. No docker, no network.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "55-testserver-login: node not found" >&2; exit 1; }
out=build/testserver-login-check
rm -rf "$out"; mkdir -p "$out/bin" "$out/data" || exit 2
trap 'kill $app 2>/dev/null; rm -rf "$out"' EXIT
app=
fail() { echo "55-testserver-login: $*" >&2; exit 1; }

node test/testserver-login-check.js || fail "the provider check failed"

# test/testserver-app.sh with a node that only records how it was started
cat > "$out/bin/node" <<EOS
#!/bin/sh
echo "\$* | PUBLIC_BASE_URL=\${PUBLIC_BASE_URL:-} OIDC_WORDPRESS_ISSUER=\${OIDC_WORDPRESS_ISSUER:-} SESSION_COOKIE_SECURE=\${SESSION_COOKIE_SECURE:-}" >> "$PWD/$out/node.calls"
exec sleep 60
EOS
chmod +x "$out/bin/node"
run_app() { # $1 public base or empty
  rm -f "$out/node.calls"
  PATH="$PWD/$out/bin:$PATH" TS_ROOT="$PWD" TS_OUT="$PWD/$out/data" TS_PORT=8750 TS_API_PORT=3000 TS_OIDC_PORT=3001 \
    TS_SECRET=s TS_MONGO_URL=mongodb://x/y TS_COMPILER_URL=http://x TS_COMPILE_TIMEOUT=1 TS_PUBLIC_BASE="$1" \
    sh test/testserver-app.sh >/dev/null 2>&1 &
  app=$!
  i=0; while [ "$i" -lt 50 ] && [ "$(cat "$out/node.calls" 2>/dev/null | wc -l)" -lt 3 ]; do sleep 0.1; i=$((i + 1)); done
  kill "$app" 2>/dev/null; wait "$app" 2>/dev/null; app=
}
run_app https://stub-opl.example.test
grep -q 'oidc-wrapper.js --port 3001 --base https://stub-opl.example.test --local http://127.0.0.1:3001 --users' "$out/node.calls" \
  || { cat "$out/node.calls"; fail "the provider is not given the public base, its loopback URL and --users"; }
grep -q 'PUBLIC_BASE_URL=https://stub-opl.example.test OIDC_WORDPRESS_ISSUER=http://127.0.0.1:3001' "$out/node.calls" \
  || { cat "$out/node.calls"; fail "the API's public base is not the tunnel's URL, or it does not discover the provider on loopback"; }
run_app ""
grep -q 'PUBLIC_BASE_URL=http://127.0.0.1:8750 OIDC_WORDPRESS_ISSUER=http://127.0.0.1:3001' "$out/node.calls" \
  || { cat "$out/node.calls"; fail "without a tunnel the public base is not the local origin"; }
echo "55-testserver-login: ok"
