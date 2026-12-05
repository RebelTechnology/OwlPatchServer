'use strict';

// The compile proxy end to end (docs/api.md, "Compile proxy"), like the editor's browser would use it: through
// the site's front door (test/preview-frontdoor.js, /api/ to the API), signed out (401, 403 without
// X-Requested-With), signed in through the mock OIDC provider (health and compile reach the stub compile service,
// bodies both ways unchanged, no cookie upstream, 413 over the limit), and signed out again after logout.
// Started by ci/full.d/75-compile-proxy.sh, which sets the environment:
//
//   SITE_URL   the front door's origin
//   IDP_URL    the mock provider's origin (its /__identity sets who signs in next)
//   STUB_URL   the stub compile service's origin (its /__last shows the last request's headers)
//   MAX_BODY   the proxy's body limit (PDLANG_COMPILER_MAX_BODY)

const assert = require('assert');
const crypto = require('crypto');

const site = process.env.SITE_URL;
const idp = process.env.IDP_URL;
const stub = process.env.STUB_URL;
const maxBody = Number(process.env.MAX_BODY);

const jar = {};
const remember = response => {
  response.headers.getSetCookie().forEach(line => {
    const [ pair ] = line.split(';');
    const at = pair.indexOf('=');
    const name = pair.slice(0, at);
    if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) {
      delete jar[name];
    } else {
      jar[name] = pair.slice(at + 1);
    }
  });
};
const cookieHeader = () => Object.entries(jar).map(([ k, v ]) => `${k}=${v}`).join('; ');

const call = async (method, path, { body, csrf = true, headers = {} } = {}) => {
  const init = { method, redirect: 'manual', headers: { Cookie: cookieHeader(), ...headers } };
  if (body !== undefined) {
    init.body = body;
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
  }
  if (csrf && method !== 'GET') {
    init.headers['X-Requested-With'] = 'XMLHttpRequest';
  }
  const response = await fetch(site + path, init);
  remember(response);
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch (e) { /* text */ }
  return { status: response.status, headers: response.headers, text, body: parsed };
};

const signIn = async identity => {
  await fetch(`${idp}/__identity`, { method: 'POST', body: JSON.stringify(identity) });
  let url = `${site}/api/login?provider=wordpress`;
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: { Cookie: cookieHeader() } });
    remember(response);
    const location = response.headers.get('location');
    assert.ok(location, `no redirect from ${url} (status ${response.status})`);
    if (location.startsWith('/')) {
      return location;
    }
    url = location;
  }
  throw new Error('too many redirects');
};

const lastUpstream = async () => (await fetch(`${stub}/__last`)).json();

const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const compileRequest = (pad = '') => JSON.stringify({
  main: 'main.pd',
  files: [ { path: 'main.pd', text: '#N canvas 0 50 450 300 12;\n#X obj 30 60 osc~ 440;\n' + pad } ],
  mode: 'pdlang',
});

const step = name => process.stdout.write(`== ${name}\n`);

const main = async () => {
  step('signed out');
  const health = await call('GET', '/api/compile/health');
  assert.strictEqual(health.status, 401, health.text);
  assert.deepStrictEqual(health.body, { success: false, status: 401, message: 'Sign in to compile.' });
  const compile = await call('POST', '/api/compile/compile', { body: compileRequest() });
  assert.strictEqual(compile.status, 401, compile.text);
  const noHeader = await call('POST', '/api/compile/compile', { body: compileRequest(), csrf: false });
  assert.strictEqual(noHeader.status, 403, 'POST without X-Requested-With must be refused');
  assert.strictEqual((await lastUpstream()), null, 'nothing reached the compile service');

  step('sign in (mock OIDC, WordPress)');
  await signIn({ sub: 'wp-51', name: 'Pd Editor User', wp_user_id: 51 });
  assert.ok(jar.opl_session, 'a session cookie was set');
  assert.strictEqual((await call('GET', '/api/me')).body.loggedIn, true);

  step('health through the proxy');
  const h = await call('GET', '/api/compile/health');
  assert.strictEqual(h.status, 200, h.text);
  assert.strictEqual(h.body.service, 'pd-editor-compile-service');
  assert.strictEqual(h.headers.get('content-type'), 'application/json; charset=utf-8');
  const upHealth = await lastUpstream();
  assert.strictEqual(upHealth.path, '/health');
  assert.strictEqual(upHealth.headers.cookie, undefined, 'no cookie upstream');

  step('compile through the proxy');
  const body = compileRequest();
  const c = await call('POST', '/api/compile/compile', { body });
  assert.strictEqual(c.status, 200, c.text);
  assert.strictEqual(c.body.ok, true);
  assert.strictEqual(c.body.key, sha256(body), 'the request body arrived unchanged');
  assert.strictEqual(Buffer.from(c.body.wasm, 'base64').subarray(0, 4).toString('latin1'), '\0asm');
  assert.strictEqual(c.headers.get('cache-control'), 'no-store');
  assert.strictEqual(c.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(!c.headers.getSetCookie().some(line => line.startsWith('stub=')), 'no cookie of the compile service comes back');
  const upCompile = await lastUpstream();
  assert.strictEqual(upCompile.path, '/compile');
  assert.strictEqual(upCompile.headers.cookie, undefined, 'no cookie upstream');
  assert.strictEqual(upCompile.headers['x-requested-with'], undefined, 'no X-Requested-With upstream');
  assert.strictEqual(upCompile.headers['content-type'], 'application/json');

  step('a large patch set (3 MiB) passes unchanged');
  const big = compileRequest('#X text 0 0 ' + 'x'.repeat(3 * 1024 * 1024) + ';\n');
  const b = await call('POST', '/api/compile/compile', { body: big });
  assert.strictEqual(b.status, 200, b.text.slice(0, 200));
  assert.strictEqual(b.body.key, sha256(big));

  step('the service\'s own refusals pass through');
  const wrongType = await call('POST', '/api/compile/compile', { body: 'main=main.pd', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.strictEqual(wrongType.status, 415, wrongType.text);
  assert.strictEqual(wrongType.body.error.code, 'unsupported-media-type');
  const invalid = await call('POST', '/api/compile/compile', { body: '{"files": []}' });
  assert.strictEqual(invalid.status, 400, invalid.text);
  assert.strictEqual(invalid.body.error.code, 'invalid-request');

  step('over the body limit');
  const tooBig = compileRequest('x'.repeat(maxBody));
  const t = await call('POST', '/api/compile/compile', { body: tooBig });
  assert.strictEqual(t.status, 413, t.text.slice(0, 200));
  assert.strictEqual(t.body.error.code, 'too-large');

  step('logout, then signed out again');
  assert.strictEqual((await call('POST', '/api/logout')).status, 204);
  assert.strictEqual((await call('GET', '/api/compile/health')).status, 401);
  assert.strictEqual((await call('POST', '/api/compile/compile', { body: compileRequest() })).status, 401);

  process.stdout.write('compile proxy flow: ok\n');
};

main().catch(err => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
