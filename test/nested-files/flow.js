'use strict';

// '/' in a patch's file names end to end (docs/api.md, "File names"), through the site's front door
// (test/preview-frontdoor.js, /api/ to the API with the raw path): sign in through the mock OIDC provider, create a
// patch, PUT and GET lib/voice.pd (ETag, 412 on a stale tag, the github list, the file on disk as
// UPLOAD_PATH/<id>/lib/voice.pd), refuse traversal attempts without reading or writing anything outside the patch's
// directory, and delete the patch with its folder. Started by ci/full.d/77-nested-files.sh, which sets:
//
//   SITE_URL     the front door's origin
//   IDP_URL      the mock provider's origin (its /__identity sets who signs in next)
//   UPLOAD_DIR   the API's UPLOAD_PATH
//   OUTSIDE_DIR  an empty directory next to it, where a secret is planted

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const site = process.env.SITE_URL;
const idp = process.env.IDP_URL;
const uploads = process.env.UPLOAD_DIR;
const outside = process.env.OUTSIDE_DIR;

const jar = {};
const remember = headers => {
  const lines = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [].concat(headers['set-cookie'] || []);
  lines.forEach(line => {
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

/** A request with the path sent exactly as given: no client-side URL parsing or normalising. */
const raw = (method, rawPath, { body, headers = {}, signedIn = true } = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(site);
  const all = { ...headers };
  if (signedIn && cookieHeader()) {
    all.Cookie = cookieHeader();
  }
  if (method !== 'GET' && method !== 'HEAD') {
    all['X-Requested-With'] = 'XMLHttpRequest';
  }
  if (body !== undefined) {
    all['Content-Type'] = all['Content-Type'] || 'text/plain';
    all['Content-Length'] = Buffer.byteLength(body);
  }
  const req = http.request({ host: hostname, port, method, path: rawPath, headers: all }, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch (e) { /* text */ }
      resolve({ status: res.statusCode, headers: res.headers, text, body: parsed });
    });
  });
  req.on('error', reject);
  if (body !== undefined) {
    req.write(body);
  }
  req.end();
});

const signIn = async identity => {
  await fetch(`${idp}/__identity`, { method: 'POST', body: JSON.stringify(identity) });
  let url = `${site}/api/login?provider=wordpress`;
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: { Cookie: cookieHeader() } });
    remember(response.headers);
    const location = response.headers.get('location');
    assert.ok(location, `no redirect from ${url} (status ${response.status})`);
    if (location.startsWith('/')) {
      return location;
    }
    url = location;
  }
  throw new Error('too many redirects');
};

const tag = text => `"${crypto.createHash('sha256').update(text).digest('hex')}"`;
const tree = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);
const step = name => process.stdout.write(`== ${name}\n`);

const MAIN = '#N canvas 0 50 450 300 12;\n#X obj 30 60 voice;\n';
const VOICE = '#N canvas 0 50 450 300 12;\n#X obj 30 60 osc~ 440;\n#X obj 30 90 outlet~;\n';

const main = async () => {
  step('sign in (mock OIDC, WordPress)');
  await signIn({ sub: 'wp-61', name: 'Nested Files User', wp_user_id: 61 });
  assert.ok(jar.opl_session, 'a session cookie was set');

  step('create a patch');
  const created = await raw('POST', '/api/patches', { body: JSON.stringify({ patch: { name: 'Nested files', compilationType: 'pd' } }), headers: { 'Content-Type': 'application/json' } });
  assert.strictEqual(created.status, 200, created.text);
  const id = created.body._id;
  const files = `/api/patch/${id}/files`;
  const dir = path.join(uploads, id);

  step('PUT Main.pd and lib/voice.pd (If-None-Match: *)');
  const mainPut = await raw('PUT', `${files}/Main.pd`, { body: MAIN, headers: { 'If-None-Match': '*' } });
  assert.strictEqual(mainPut.status, 201, mainPut.text);
  const voicePut = await raw('PUT', `${files}/lib/voice.pd`, { body: VOICE, headers: { 'If-None-Match': '*' } });
  assert.strictEqual(voicePut.status, 201, voicePut.text);
  assert.strictEqual(voicePut.headers.etag, tag(VOICE));
  assert.strictEqual(voicePut.headers.location, `${files}/lib/voice.pd`);
  assert.deepStrictEqual(voicePut.body, { success: true, name: 'lib/voice.pd', path: `${files}/lib/voice.pd`, etag: tag(VOICE) });
  assert.deepStrictEqual(tree(dir), [ 'Main.pd', 'lib', 'lib/voice.pd' ]);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'lib', 'voice.pd'), 'utf8'), VOICE);

  step('GET lib/voice.pd, signed out too');
  const voiceGet = await raw('GET', `${files}/lib/voice.pd`, { signedIn: false });
  assert.strictEqual(voiceGet.status, 200, voiceGet.text);
  assert.strictEqual(voiceGet.text, VOICE);
  assert.strictEqual(voiceGet.headers.etag, tag(VOICE));
  assert.strictEqual(voiceGet.headers['content-type'], 'text/plain; charset=utf-8');
  assert.strictEqual((await raw('GET', `${files}/lib/voice.pd`, { headers: { 'If-None-Match': tag(VOICE) } })).status, 304);

  step('the github list');
  const patch = await raw('GET', `/api/patch/${id}`);
  assert.strictEqual(patch.status, 200, patch.text);
  assert.deepStrictEqual(patch.body.result.github, [ `${files}/Main.pd`, `${files}/lib/voice.pd` ]);

  step('replace with If-Match; a stale tag is 412');
  const changed = VOICE + '#X obj 30 120 dac~;\n';
  const replaced = await raw('PUT', `${files}/lib/voice.pd`, { body: changed, headers: { 'If-Match': tag(VOICE) } });
  assert.strictEqual(replaced.status, 200, replaced.text);
  assert.strictEqual(replaced.headers.etag, tag(changed));
  const stale = await raw('PUT', `${files}/lib/voice.pd`, { body: 'stale', headers: { 'If-Match': tag(VOICE) } });
  assert.strictEqual(stale.status, 412, stale.text);
  assert.strictEqual(stale.headers.etag, tag(changed));
  assert.strictEqual((await raw('GET', `${files}/lib/voice.pd`)).text, changed);

  step('signed out, a PUT is refused');
  const anonymous = await raw('PUT', `${files}/lib/other.pd`, { body: 'x', headers: { 'If-None-Match': '*' }, signedIn: false });
  assert.strictEqual(anonymous.status, 401, anonymous.text);

  step('traversal attempts are refused');
  fs.writeFileSync(path.join(uploads, 'secret.pd'), 'secret');
  fs.writeFileSync(path.join(outside, 'secret.pd'), 'secret');
  const before = { uploads: tree(uploads), outside: tree(outside) };
  const attempts = [
    '../secret.pd', '../../secret.pd', 'lib/../../secret.pd', '../../../outside/secret.pd',
    '%2e%2e/secret.pd', 'lib/%2e%2e/%2e%2e/secret.pd', '..%2Fsecret.pd', '%2e%2e%2F%2e%2e%2Fsecret.pd', 'lib%2Fvoice.pd',
    '%2Fetc%2Fpasswd', '/etc/passwd', '..%5Csecret.pd', 'lib%5Cvoice.pd', 'lib%00/voice.pd', 'voice.pd%00.pd',
    'a/b/c/d.pd', 'lib/.voice.pd', 'a/' + 'x'.repeat(200) + '.pd',
  ];
  for (const rest of attempts) {
    const read = await raw('GET', `${files}/${rest}`);
    assert.ok([ 400, 404 ].includes(read.status), `GET ${rest}: ${read.status}`);
    assert.ok(!read.text.includes('secret'), `GET ${rest} served the secret`);
    for (const headers of [ { 'If-None-Match': '*' }, { 'If-Match': '*' } ]) {
      const write = await raw('PUT', `${files}/${rest}`, { body: 'pwned', headers });
      assert.ok([ 400, 404 ].includes(write.status), `PUT ${rest} ${JSON.stringify(headers)}: ${write.status} ${write.text}`);
    }
  }
  const encodedSlash = await raw('PUT', `${files}/lib%2Fvoice.pd`, { body: 'x', headers: { 'If-Match': '*' } });
  assert.strictEqual(encodedSlash.status, 400);
  assert.strictEqual(encodedSlash.body.message, 'Invalid file name.');
  assert.deepStrictEqual(tree(uploads), before.uploads, 'nothing was written below the upload root');
  assert.deepStrictEqual(tree(outside), before.outside, 'nothing was written outside it');
  assert.strictEqual(fs.readFileSync(path.join(uploads, 'secret.pd'), 'utf8'), 'secret');
  assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.pd'), 'utf8'), 'secret');
  assert.deepStrictEqual((await raw('GET', `/api/patch/${id}`)).body.result.github, [ `${files}/Main.pd`, `${files}/lib/voice.pd` ]);

  step('delete the patch: its folder goes too');
  const deleted = await raw('DELETE', `/api/patch/${id}`);
  assert.strictEqual(deleted.status, 200, deleted.text);
  assert.strictEqual(fs.existsSync(dir), false);
  assert.strictEqual((await raw('GET', `${files}/lib/voice.pd`)).status, 404);
  fs.rmSync(path.join(uploads, 'secret.pd'));
};

main().then(() => process.stdout.write('nested files flow: ok\n'), error => {
  process.stderr.write(`nested files flow: ${error.stack || error}\n`);
  process.exit(1);
});
