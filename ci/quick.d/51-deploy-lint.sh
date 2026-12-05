#!/bin/sh
# , offline: the production compose file (alone and with the mock OIDC override) is valid with a generated env
# file, and says what the deployment promises: only web publishes a port (on 127.0.0.1 by default), mongo and the
# compiler are on the internal network alone, the compiler has init and a non-root user, the API image has no PHP
# or toolchain, nginx waits longer than the compiler, deploy/web.Dockerfile copies every local file: package of the SPA
# (the vendored pd-editor tarballs) before its npm ci, and no env file or secret is committed. With the `pdlang`
# profile, the pdlang compile service (both compose files) is in the API's network namespace and publishes nothing.
# nginx serves /pdlang/ (the in-browser compiler, installed by hand in DATA_DIR/pdlang and mounted read-only) from
# locations with the security headers, the cache headers, pdlang.wasm.gz precompressed (gzip_static) and a 404 for
# anything not found; the optional brotli includes (pdlang-brotli-*.conf, copied and loaded by web.Dockerfile).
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
// The in-browser compiler the operator installs (docs/install.md): DATA_DIR/pdlang, read-only, at nginx's /pdlang/.
const pdlangDir = (s.web.volumes || []).find(v => v.target === '/usr/share/nginx/html/pdlang');
if (!pdlangDir) bad.push('web does not mount the pdlang directory at /usr/share/nginx/html/pdlang');
else {
  if (pdlangDir.type !== 'bind' || !String(pdlangDir.source).endsWith('/data/pdlang')) bad.push(`web's pdlang mount is ${JSON.stringify(pdlangDir)}, not DATA_DIR/pdlang`);
  if (pdlangDir.read_only !== true) bad.push('web mounts the pdlang directory writable');
}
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

# The pdlang compile service (profile `pdlang`): off by default (above: five services), and with the profile on, in
# the API's network namespace with nothing published, locked down like the others, with the API's body limit.
COMPOSE_PROFILES=pdlang PDLANG_COMPILER_IMAGE=lint-pdlang:test PDLANG_COMPILER_URL=http://127.0.0.1:8741 \
  deploy/compose.sh --env-file "$out/env" -f deploy/docker-compose.yml config --format json > "$out/pdlang.json" 2> "$out/pdlang.err" \
  || { cat "$out/pdlang.err"; fail "docker-compose.yml does not validate with the pdlang profile"; }
COMPOSE_PROFILES=pdlang PDLANG_COMPILER_IMAGE=lint-pdlang:test COMPOSE_PROJECT_NAME=lint API_HOST_PORT=3999 \
  deploy/compose.sh --env-file /dev/null -f deploy/docker-compose.dev.yml config --format json > "$out/pdlang-dev.json" 2> "$out/pdlang-dev.err" \
  || { cat "$out/pdlang-dev.err"; fail "docker-compose.dev.yml does not validate with the pdlang profile"; }
node - "$out/stack.json" "$out/pdlang.json" "$out/pdlang-dev.json" <<'EOF' || exit 1
const fs = require('fs');
const [ plain, prod, dev ] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const bad = [];
if (plain.services.api.environment.PDLANG_COMPILER_URL !== '') bad.push(`PDLANG_COMPILER_URL defaults to ${plain.services.api.environment.PDLANG_COMPILER_URL}`);
const names = Object.keys(prod.services).sort().join(',');
if (names !== 'api,compiler,compiler-owl3,mongo,pdlang-compiler,web') bad.push(`with the pdlang profile the services are ${names}`);
for (const [ file, stack ] of [ [ 'docker-compose.yml', prod ], [ 'docker-compose.dev.yml', dev ] ]) {
  const svc = stack.services['pdlang-compiler'];
  if (!svc) {
    bad.push(`${file}: no pdlang-compiler with the pdlang profile`);
    continue;
  }
  if ((svc.ports || []).length || (svc.expose || []).length) bad.push(`${file}: pdlang-compiler publishes ${JSON.stringify(svc.ports || svc.expose)}`);
  if (svc.network_mode !== 'service:api') bad.push(`${file}: pdlang-compiler network_mode is ${svc.network_mode}`);
  if (svc.networks && Object.keys(svc.networks).length) bad.push(`${file}: pdlang-compiler is on ${Object.keys(svc.networks)}`);
  if (svc.image !== 'lint-pdlang:test') bad.push(`${file}: pdlang-compiler image is ${svc.image}, not PDLANG_COMPILER_IMAGE`);
  if (!(svc.cap_drop || []).includes('ALL')) bad.push(`${file}: pdlang-compiler keeps its capabilities`);
  if (!(svc.security_opt || []).includes('no-new-privileges:true')) bad.push(`${file}: pdlang-compiler lacks no-new-privileges`);
  if (svc.environment.PDE_COMPILER_PORT !== '8741') bad.push(`${file}: pdlang-compiler port is ${svc.environment.PDE_COMPILER_PORT}`);
  if (svc.environment.PDE_COMPILER_MAX_BODY !== stack.services.api.environment.PDLANG_COMPILER_MAX_BODY) bad.push(`${file}: the API's and the compile service's body limits differ`);
}
const p = prod.services['pdlang-compiler'];
if (p) {
  if (p.read_only !== true) bad.push('pdlang-compiler has a writable root file system');
  if (!/^\d+:\d+$/.test(String(p.user)) || /^0:/.test(String(p.user))) bad.push(`pdlang-compiler runs as ${p.user}`);
  if (prod.services.api.environment.PDLANG_COMPILER_URL !== 'http://127.0.0.1:8741') bad.push('PDLANG_COMPILER_URL is not passed to the API');
}
if (bad.length) {
  console.error('51-deploy-lint: ' + bad.join('\n51-deploy-lint: '));
  process.exit(1);
}
console.log('pdlang compile service: ok');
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

# nginx /pdlang/ (docs/pd-editor-run.md 2.2): the three locations, each with the security headers (a location with
# its own add_header loses the server's) and the right cache header, the files found or 404, the explicit types.
# nginx -t on the real image is in ci/full.d/76-pdlang-serving.sh (this check needs no docker daemon).
node - "$conf" <<'EOF' || exit 1
const fs = require('fs');
const conf = fs.readFileSync(process.argv[2], 'utf8').replace(/#.*$/gm, '');
const bad = [];
// The body of `location <selector> { ... }` (one level of nested braces, for `types { }`).
const block = sel => {
  const i = conf.indexOf(`location ${sel} {`);
  if (i < 0) return null;
  const open = i + `location ${sel} `.length;
  let depth = 0;
  for (let j = open; j < conf.length; j++) {
    if (conf[j] === '{') depth++;
    if (conf[j] === '}' && --depth === 0) return conf.slice(open + 1, j);
  }
  return null;
};
const want = {
  '= /pdlang/version.json': [ /add_header Cache-Control "no-store" always;/, /try_files \$uri =404;/ ],
  // pdlang.wasm is installed as pdlang.wasm.gz only (D37): served precompressed, unpacked for a client without gzip
  '~ "^/pdlang/[0-9a-f]{40}/pdlang\\.(wasm|js)$"': [
    /add_header Cache-Control \$pdlang_cache_control always;/, /gzip_static always;/, /gunzip on;/,
    /types\s*\{[^}]*application\/wasm wasm;[^}]*text\/javascript js;[^}]*\}/,
  ],
  '/pdlang/': [ /add_header Cache-Control "no-store" always;/, /return 404;/ ],
};
for (const [ sel, res ] of Object.entries(want)) {
  const b = block(sel);
  if (b === null) { bad.push(`no location ${sel}`); continue; }
  if (!b.includes('include /etc/nginx/owl/security-headers.conf;')) bad.push(`location ${sel} does not include security-headers.conf`);
  for (const re of res) if (!re.test(b)) bad.push(`location ${sel} lacks ${re}`);
}
// try_files $uri looks for the uncompressed file only, so it would make an installed pdlang.wasm.gz a 404.
{
  const b = block('~ "^/pdlang/[0-9a-f]{40}/pdlang\\.(wasm|js)$"');
  if (b !== null && /try_files/.test(b)) bad.push('the pdlang file location has try_files, which hides pdlang.wasm.gz');
}
// Brotli (docs/install.md, "Brotli"): the pdlang file location and the server include the pdlang-brotli-* files
// through a `*` pattern (optional: absent on an nginx without the module); the location's include never sets
// brotli_static (with no .br it makes gunzip unpack the .gz for a browser that takes gzip, ci/full.d/76).
{
  const b = block('~ "^/pdlang/[0-9a-f]{40}/pdlang\\.(wasm|js)$"');
  if (b !== null && !b.includes('include /etc/nginx/owl/pdlang-brotli-location*.conf;')) bad.push('the pdlang file location does not include pdlang-brotli-location*.conf');
  if (!/^ {4}include \/etc\/nginx\/owl\/pdlang-brotli-server\*\.conf;$/m.test(conf)) bad.push('the server does not include pdlang-brotli-server*.conf');
  if (/^\s*brotli_/m.test(conf)) bad.push('default.conf sets a brotli directive: it must also load on an nginx without the module');
  const dir = require('path').dirname(process.argv[2]);
  const loc = fs.readFileSync(`${dir}/pdlang-brotli-location.conf`, 'utf8').replace(/#.*$/gm, '');
  const srv = fs.readFileSync(`${dir}/pdlang-brotli-server.conf`, 'utf8').replace(/#.*$/gm, '');
  if (/brotli_static/.test(loc)) bad.push('pdlang-brotli-location.conf sets brotli_static');
  if (!/if \(-f \$request_filename\.br\)/.test(loc) || !/rewrite .* \/pdlang-br\/\$1 last;/.test(loc)) bad.push('pdlang-brotli-location.conf does not send a file with a .br to /pdlang-br/');
  for (const re of [ /location \^~ \/pdlang-br\/ \{/, /internal;/, /alias \/usr\/share\/nginx\/html\/pdlang\/;/, /brotli_static on;/,
    /gzip_static always;/, /gunzip on;/, /include \/etc\/nginx\/owl\/security-headers\.conf;/,
    /add_header Cache-Control \$pdlang_cache_control always;/, /types\s*\{[^}]*application\/wasm wasm;[^}]*\}/ ]) {
    if (!re.test(srv)) bad.push(`pdlang-brotli-server.conf lacks ${re}`);
  }
  const df = fs.readFileSync('deploy/web.Dockerfile', 'utf8');
  if (!/^COPY deploy\/nginx\/pdlang-brotli-location\.conf deploy\/nginx\/pdlang-brotli-server\.conf \/etc\/nginx\/owl\/$/m.test(df)) bad.push('deploy/web.Dockerfile does not copy the pdlang-brotli-*.conf files');
  if (!/^RUN \{ echo 'load_module modules\/ngx_http_brotli_static_module\.so;'/m.test(df)) bad.push('deploy/web.Dockerfile does not load the brotli static module');
  if (!/--with-compat --add-dynamic-module=/.test(df)) bad.push('deploy/web.Dockerfile does not build the brotli module with --with-compat');
}
// A ^~ /pdlang/ prefix would stop nginx from trying the regex location.
if (/location\s+\^~\s+\/pdlang\//.test(conf)) bad.push('a ^~ /pdlang/ location hides the pdlang file location');
// The immutable header only on found files: the map gives 404s no-store.
const map = /map \$status \$pdlang_cache_control \{([^}]*)\}/.exec(conf);
if (!map) bad.push('no map $status $pdlang_cache_control');
else {
  if (!/\b200 "public, max-age=31536000, immutable";/.test(map[1])) bad.push('the pdlang map does not make 200 immutable');
  if (!/default "no-store";/.test(map[1])) bad.push('the pdlang map default is not no-store');
}
if (bad.length) {
  console.error('51-deploy-lint: ' + bad.join('\n51-deploy-lint: '));
  process.exit(1);
}
console.log('nginx /pdlang/: ok');
EOF

# The API image: Node only.
if grep -v '^#' api/Dockerfile | grep -iE 'php|composer|gcc|emsdk|emscripten|faust|hvcc|OwlProgram|python|apt(-get)? install' > "$out/dockerfile.hits"; then
  cat "$out/dockerfile.hits"; fail "api/Dockerfile still installs a toolchain or PHP"
fi
grep -q '^USER ' api/Dockerfile || fail "api/Dockerfile does not set a user"
echo "api/Dockerfile: ok"

# deploy/web.Dockerfile: every local `file:` package the SPA installs (spa/package.json dependencies and overrides,
# and the lockfile's `resolved` entries, e.g. the vendored pd-editor tarballs in spa/vendor/) is copied into the
# build stage before its `npm ci`, and is not excluded by .dockerignore. Otherwise the image's npm ci fails, which
# only ci/full.d/90-deploy-stack.sh would show (cycle 10: spa/vendor/ was copied after npm ci).
node - deploy/web.Dockerfile spa/package.json spa/package-lock.json .dockerignore <<'EOF' || exit 1
const fs = require('fs');
const path = require('path');
const [ dockerfile, pkgFile, lockFile, ignoreFile ] = process.argv.slice(2);
const bad = [];
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
const specs = new Set();
const add = v => { if (typeof v === 'string' && v.startsWith('file:')) specs.add(path.posix.normalize(v.slice(5))); };
for (const field of [ 'dependencies', 'devDependencies', 'optionalDependencies', 'overrides' ]) {
  for (const v of Object.values(pkg[field] || {})) add(v);
}
for (const p of Object.values(lock.packages || {})) add(p.resolved);
// The first stage, up to its first `RUN npm ci`: WORKDIR and the COPY lines before it (sources are repo-relative).
const lines = fs.readFileSync(dockerfile, 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
let workdir = '/';
const copies = [];
let ci = false;
for (const l of lines.slice(1)) {
  if (/^FROM\s/i.test(l)) break;
  const w = /^WORKDIR\s+(\S+)/i.exec(l);
  if (w) workdir = path.posix.resolve(workdir, w[1]);
  const c = /^COPY\s+(?!--from)(.+)$/i.exec(l);
  if (c) {
    const parts = c[1].split(/\s+/).filter(x => !x.startsWith('--'));
    const dest = path.posix.resolve(workdir, parts.pop());
    for (const src of parts) copies.push({ src: src.replace(/\/+$/, ''), dest });
  }
  if (/^RUN\s.*\bnpm\s+ci\b/i.test(l)) { ci = true; break; }
}
if (!ci) bad.push(`${dockerfile}: no RUN npm ci in the build stage`);
const spaDir = path.posix.resolve(workdir); // package.json is copied to the WORKDIR
const copied = target => copies.some(({ src, dest }) => {
  // `COPY spa/vendor/ ./vendor/` puts spa/vendor/<x> at <dest>/<x>; a file source lands at <dest> (or <dest>/<base>).
  const rel = path.posix.relative(src, target);
  if (rel.startsWith('..') || path.posix.isAbsolute(rel)) return false;
  const inImage = rel === '' ? dest : path.posix.join(dest, rel);
  return inImage === path.posix.join(spaDir, path.posix.relative('spa', target))
    || (rel === '' && path.posix.join(dest, path.posix.basename(src)) === path.posix.join(spaDir, path.posix.relative('spa', target)));
});
const ignore = fs.readFileSync(ignoreFile, 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
// .dockerignore here is "* then !spa ...": a path is sent when the last matching rule is a ! rule.
const sent = target => {
  let ok = true;
  for (const r of ignore) {
    const neg = r.startsWith('!');
    const pat = (neg ? r.slice(1) : r).replace(/^\/+|\/+$/g, '');
    const re = new RegExp('^' + pat.split('**/').map(s => s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('(?:.*/)?') + '(?:/|$)');
    if (re.test(target)) ok = neg;
  }
  return ok;
};
if (!specs.size) bad.push(`${pkgFile} has no file: packages (the vendored pd-editor tarballs are expected)`);
for (const s of specs) {
  const target = path.posix.join('spa', s);
  if (!fs.existsSync(target)) bad.push(`${target} (file: in ${pkgFile} or its lockfile) does not exist`);
  if (!copied(target)) bad.push(`${dockerfile} does not copy ${target} into ${spaDir} before npm ci`);
  if (!sent(target)) bad.push(`.dockerignore excludes ${target} from the build context`);
}
if (bad.length) {
  console.error('51-deploy-lint: ' + bad.join('\n51-deploy-lint: '));
  process.exit(1);
}
console.log(`web.Dockerfile: ok (${specs.size} file: packages copied before npm ci)`);
EOF

# No env file or secret in the repository.
if git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v 'example'; then fail "an env file is tracked"; fi
git check-ignore -q deploy/.env || fail "deploy/.env is not gitignored"
if git ls-files deploy | xargs grep -lE '(SESSION_SECRET|CLIENT_SECRET)=[A-Za-z0-9_-]{16,}' 2>/dev/null; then fail "a secret is committed under deploy/"; fi
echo "51-deploy-lint: ok"
