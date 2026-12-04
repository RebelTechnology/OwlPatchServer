#!/bin/sh
# , offline: the production compose file (alone and with the mock OIDC override) is valid with a generated env
# file, and says what the deployment promises: only web publishes a port (on 127.0.0.1 by default), mongo and the
# compiler are on the internal network alone, the compiler has init and a non-root user, the API image has no PHP
# or toolchain, nginx waits longer than the compiler, and no env file or secret is committed.
# Needs no docker daemon, only the compose binary (deploy/compose.sh) and node. The stack itself is
# ci/full.d/90-deploy-stack.sh.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "51-deploy-lint: node not found" >&2; exit 1; }
out=build/deploy-lint
rm -rf "$out"
mkdir -p "$out" || exit 2
trap 'rm -rf "$out/data" "$out/env"' EXIT
fail() { echo "51-deploy-lint: $*" >&2; exit 1; }

COMPOSE_PROJECT_NAME=lint DATA_DIR="$(pwd)/$out/data" deploy/make-env.sh "$out/env" > /dev/null || fail "make-env.sh failed"
deploy/make-env.sh "$out/env" > /dev/null 2>&1 && fail "make-env.sh overwrote an existing file"

deploy/compose.sh --env-file "$out/env" -f deploy/docker-compose.yml config --format json > "$out/stack.json" 2> "$out/stack.err" \
  || { cat "$out/stack.err"; fail "docker-compose.yml does not validate"; }
OIDC_WORDPRESS_CLIENT_ID=x OIDC_WORDPRESS_CLIENT_SECRET=y \
  deploy/compose.sh --env-file "$out/env" -f deploy/docker-compose.yml -f deploy/docker-compose.oidc-mock.yml config -q 2> "$out/mock.err" \
  || { cat "$out/mock.err"; fail "docker-compose.oidc-mock.yml does not validate"; }

node - "$out/stack.json" <<'EOF' || exit 1
const fs = require('fs');
const stack = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const bad = [];
const s = stack.services;
const names = Object.keys(s).sort().join(',');
if (names !== 'api,compiler,compiler-owl3,mongo,web') bad.push(`services are ${names}`);
for (const [ name, svc ] of Object.entries(s)) {
  const ports = svc.ports || [];
  if (name === 'web') {
    if (ports.length !== 1 || ports[0].host_ip !== '127.0.0.1' || String(ports[0].target) !== '8080') {
      bad.push(`web publishes ${JSON.stringify(ports)}`);
    }
  } else if (ports.length) {
    bad.push(`${name} publishes ${JSON.stringify(ports)}`);
  }
  if ((svc.volumes || []).some(v => v.type === 'volume')) bad.push(`${name} has a named volume`);
  if (!(svc.cap_drop || []).includes('ALL')) bad.push(`${name} keeps its capabilities`);
}
const env_ = s.api.environment;
const nets = name => Object.keys(s[name].networks || {}).sort().join(',');
if (nets('mongo') !== 'backend') bad.push(`mongo is on ${nets('mongo')}`);
for (const c of [ 'compiler', 'compiler-owl3' ]) {
  if (nets(c) !== 'backend') bad.push(`${c} is on ${nets(c)}`);
  if (s[c].init !== true) bad.push(`${c} has no init`);
  if (!/^10001(:|$)/.test(String(s[c].user))) bad.push(`${c} runs as ${s[c].user}`);
  if (!s[c].tmpfs || !s[c].tmpfs.some(t => String(t).startsWith('/jobs'))) bad.push(`${c} has no tmpfs /jobs`);
  if (Number(env_.COMPILE_TIMEOUT) !== Number(s[c].environment.COMPILE_TIMEOUT)) bad.push(`API and ${c} time-outs differ`);
}
if (s.compiler.build.args.OWL_PLATFORM !== 'OWL2' || s['compiler-owl3'].build.args.OWL_PLATFORM !== 'OWL3') bad.push('the compilers are not built for OWL2 and OWL3');
if (nets('api') !== 'backend,frontend') bad.push(`api is on ${nets('api')}`);
if (nets('web') !== 'frontend') bad.push(`web is on ${nets('web')}`);
if (!stack.networks.backend || stack.networks.backend.internal !== true) bad.push('the backend network is not internal');
if (!/^\d+:\d+$/.test(String(s.api.user)) || /^0:/.test(String(s.api.user))) bad.push(`the API runs as ${s.api.user}`);
if (!/^\d+:\d+$/.test(String(s.mongo.user)) || /^0:/.test(String(s.mongo.user))) bad.push(`mongo runs as ${s.mongo.user}`);
const env = s.api.environment;
if (env.COMPILER_URL !== 'http://compiler:8080') bad.push(`COMPILER_URL is ${env.COMPILER_URL}`);
if (env.COMPILER_URL_OWL3 !== 'http://compiler-owl3:8080') bad.push(`COMPILER_URL_OWL3 is ${env.COMPILER_URL_OWL3}`);
if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) bad.push('no generated SESSION_SECRET');
if (bad.length) {
  console.error('51-deploy-lint: ' + bad.join('\n51-deploy-lint: '));
  process.exit(1);
}
console.log('compose file: ok');
EOF

# nginx: every proxy time-out well above the compiler's 180 s default, the redirect and the fallback present.
conf=deploy/nginx/default.conf
for want in 'proxy_read_timeout 300s;' 'proxy_send_timeout 300s;' 'try_files $uri $uri/ /index.html;' 'return 301' 'proxy_pass http://api:3000/;'; do
  grep -qF "$want" "$conf" || fail "$conf lacks '$want'"
done
for header in X-Content-Type-Options X-Frame-Options Referrer-Policy Content-Security-Policy Strict-Transport-Security; do
  grep -q "$header" deploy/nginx/security-headers.conf || fail "no $header header"
done
echo "nginx config: ok"

# The API image: Node only.
if grep -v '^#' api/Dockerfile | grep -iE 'php|composer|gcc|emsdk|emscripten|faust|hvcc|OwlProgram|python|apt(-get)? install' > "$out/dockerfile.hits"; then
  cat "$out/dockerfile.hits"; fail "api/Dockerfile still installs a toolchain or PHP"
fi
grep -q '^USER ' api/Dockerfile || fail "api/Dockerfile does not set a user"
echo "api/Dockerfile: ok"

# No env file or secret in the repository.
if git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v 'example'; then fail "an env file is tracked"; fi
git check-ignore -q deploy/.env || fail "deploy/.env is not gitignored"
if git ls-files deploy | xargs grep -lE '(SESSION_SECRET|CLIENT_SECRET)=[A-Za-z0-9_-]{16,}' 2>/dev/null; then fail "a secret is committed under deploy/"; fi
echo "51-deploy-lint: ok"
