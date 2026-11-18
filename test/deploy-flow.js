'use strict';
// The user-facing flow against the running production stack, through its one published port
// (ci/full.d/90-deploy-stack.sh starts the stack with the mock OIDC provider and runs this):
//
//   1. GET /api/login?provider=wordpress: 302 to the mock provider's /authorize (the API found it by discovery).
//   2. The authorize hop runs inside the provider's container, whose address the host cannot reach: it answers
//      302 to <base>/api/login/callback?code=...&state=...
//   3. That callback, with the login cookie, answers 302 and starts a session; GET /api/me shows the user.
//   4. Upload the Gain fixture, save it as a patch, PUT /api/builds/:id (the compiler container), then read the
//      .syx and the web build back. Everything is sent through nginx, as the browser does.
//
// Environment: BASE_URL (http://127.0.0.1:<port>), OIDC_CONTAINER, FIXTURE_DIR (compiler/test/fixtures/Gain),
// SYX_CHECK (compiler/test/syx.js), OUT_DIR.

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const env = name => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
};

const step = text => process.stdout.write(`== ${text}\n`);

const main = async () => {
  const base = env('BASE_URL');
  const fixture = env('FIXTURE_DIR');
  const out = env('OUT_DIR');
  const { check } = require(env('SYX_CHECK'));
  const jar = new Map();

  const remember = response => {
    response.headers.getSetCookie().forEach(line => {
      const [ pair ] = line.split(';');
      const at = pair.indexOf('=');
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    });
  };
  const cookie = () => [ ...jar ].map(([ k, v ]) => `${k}=${v}`).join('; ');

  const call = async (method, url, { json, form } = {}) => {
    const headers = {};
    if (jar.size) {
      headers.Cookie = cookie();
    }
    if (method !== 'GET') {
      headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) {
      body = form;
    }
    const response = await fetch(base + url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(300000) });
    remember(response);
    const buffer = Buffer.from(await response.arrayBuffer());
    let parsed = null;
    try {
      parsed = JSON.parse(buffer.toString('utf8'));
    } catch (e) { /* a build */ }
    return { status: response.status, headers: response.headers, buffer, body: parsed };
  };

  step('GET /api/login?provider=wordpress: redirect to the mock provider');
  const login = await call('GET', '/api/login?provider=wordpress&returnTo=/patches');
  assert.strictEqual(login.status, 302);
  const authorize = login.headers.get('location');
  assert.match(authorize, /^http:\/\/127\.0\.0\.1:4010\/authorize\?/, authorize);
  assert.ok(jar.size > 0, 'no login cookie');

  step('the authorize hop, inside the provider container');
  const hop = execFileSync('docker', [ 'exec', env('OIDC_CONTAINER'), 'node', '-e',
    'fetch(process.argv[1], { redirect: "manual" }).then(r => { process.stdout.write(r.status + " " + r.headers.get("location")); })',
    authorize ], { encoding: 'utf8' });
  const [ hopStatus, callback ] = hop.split(' ');
  assert.strictEqual(hopStatus, '302', hop);
  assert.ok(callback.startsWith(`${base}/api/login/callback?`), callback);

  step('the callback through nginx: a session');
  const back = await call('GET', callback.slice(base.length));
  assert.strictEqual(back.status, 302, `${back.status} ${back.buffer.toString('utf8').slice(0, 200)}`);
  assert.strictEqual(back.headers.get('location'), '/patches');
  const me = await call('GET', '/api/me');
  assert.strictEqual(me.status, 200);
  process.stdout.write(`${JSON.stringify(me.body)}\n`);
  assert.ok(JSON.stringify(me.body).includes('Mock User'), 'not signed in as the mock user');

  const upload = async files => {
    const form = new FormData();
    files.forEach(([ name, content ]) => form.append('files', new Blob([ content ]), name));
    const { status, body } = await call('POST', '/api/uploads', { form });
    assert.strictEqual(status, 200, JSON.stringify(body));
    body.files.forEach(f => assert.strictEqual(f.err, false, f.msg));
    return body;
  };

  step('POST /api/uploads, POST /api/patches');
  const uploaded = await upload([ 'GainPatch.hpp', 'GainCurve.h' ].map(name => [ name, fs.readFileSync(path.join(fixture, name)) ]));
  const created = await call('POST', '/api/patches', {
    json: {
      fileUploadToken: uploaded.fileUploadToken,
      patch: {
        name: 'Gain',
        compilationType: 'cpp',
        inputs: 2,
        outputs: 2,
        parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' } ],
        github: uploaded.files.map(f => f.path),
      },
    },
  });
  assert.strictEqual(created.status, 200, JSON.stringify(created.body));
  const patch = created.body;
  process.stdout.write(`patch ${patch._id} (${patch.seoName})\n`);

  step('PUT /api/builds/:id: the compiler container');
  const started = Date.now();
  const built = await call('PUT', `/api/builds/${patch._id}`);
  assert.strictEqual(built.status, 200, JSON.stringify(built.body));
  assert.strictEqual(built.body.success, true, `${built.body.message}\n${built.body.stdout}\n${built.body.stderr}`);
  process.stdout.write(`compiled in ${Date.now() - started} ms\n`);

  step('GET /api/builds/:id: the .syx and the web build');
  const syx = await call('GET', `/api/builds/${patch._id}?format=sysex&download=1`);
  assert.strictEqual(syx.status, 200);
  fs.writeFileSync(path.join(out, 'patch.syx'), syx.buffer);
  const parsed = check(syx.buffer);
  assert.ok(parsed.size >= 1024, `the binary is only ${parsed.size} bytes`);
  process.stdout.write(`.syx ${syx.buffer.length} bytes: ${JSON.stringify(Object.assign({}, parsed, { data: undefined }))}\n`);
  const js = await call('GET', `/api/builds/${patch._id}?format=js&download=0`);
  assert.strictEqual(js.status, 200);
  assert.ok(js.buffer.length > 1000, `web build is ${js.buffer.length} bytes`);
  fs.writeFileSync(path.join(out, 'patch.min.js'), js.buffer);

  process.stdout.write('OK\n');
};

main().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.stderr.write('\n');
  process.exit(1);
});
