'use strict';
// The API's build path against the real compiler (ci/full.d/72-api-compiler-int.sh starts everything):
// a user and a session straight in Mongo, the Gain fixture uploaded (POST /uploads) and saved as a patch
// (POST /patches with the token), PUT /builds/:id through the compiler, then the stored builds read back:
// GET /patch/:id has the build flags, GET /builds/:id gives a well-formed OWL .syx (compiler/test/syx.js) and the
// web build. A broken copy of the patch must answer HTTP 200 success:false with the compiler's error.
//
// Environment:
//   API_URL         the API (no /api prefix), on 127.0.0.1
//   MONGO_URL       its database
//   SESSION_SECRET  the API's, to make a session id
//   API_DIR         api/ (for the mongodb driver)
//   FIXTURE_DIR     compiler/test/fixtures/Gain
//   SYX_CHECK       compiler/test/syx.js
//   OUT_DIR         where to write the downloaded builds

const assert = require('assert');
const crypto = require('crypto');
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
  const api = env('API_URL');
  const secret = env('SESSION_SECRET');
  const fixture = env('FIXTURE_DIR');
  const out = env('OUT_DIR');
  const { check } = require(env('SYX_CHECK'));

  step('a user and a session in Mongo');
  const { MongoClient } = require(require.resolve('mongodb', { paths: [ env('API_DIR') ] }));
  const db = await MongoClient.connect(env('MONGO_URL'));
  const user = await db.collection('users').insertOne({ wpUserId: 7, displayName: 'Integration', isAdmin: false, identities: [], createdAt: new Date() });
  const sid = crypto.randomBytes(24).toString('base64url');
  const now = new Date();
  await db.collection('sessions').insertOne({
    sidHash: crypto.createHmac('sha256', secret).update(sid).digest('hex'),
    userId: String(user.insertedId),
    createdAt: now,
    lastSeen: now,
  });
  await db.close();

  const call = async (method, url, { json, form } = {}) => {
    const headers = { Cookie: `opl_session=${sid}` };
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
    const response = await fetch(api + url, { method, headers, body, signal: AbortSignal.timeout(300000) });
    const buffer = Buffer.from(await response.arrayBuffer());
    let parsed = null;
    try {
      parsed = JSON.parse(buffer.toString('utf8'));
    } catch (e) { /* a build */ }
    return { status: response.status, headers: response.headers, buffer, body: parsed };
  };

  const upload = async files => {
    const form = new FormData();
    files.forEach(([ name, content ]) => form.append('files', new Blob([ content ]), name));
    const { status, body } = await call('POST', '/uploads', { form });
    assert.strictEqual(status, 200, JSON.stringify(body));
    body.files.forEach(f => assert.strictEqual(f.err, false, f.msg));
    return body;
  };

  const create = async (name, files) => {
    const uploaded = await upload(files);
    const { status, body } = await call('POST', '/patches', {
      json: {
        fileUploadToken: uploaded.fileUploadToken,
        patch: {
          name,
          compilationType: 'cpp',
          inputs: 2,
          outputs: 2,
          parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' } ],
          github: uploaded.files.map(f => f.path),
        },
      },
    });
    assert.strictEqual(status, 200, JSON.stringify(body));
    return body;
  };

  const sources = [ 'GainPatch.hpp', 'GainCurve.h' ].map(name => [ name, fs.readFileSync(path.join(fixture, name)) ]);

  step('POST /uploads, POST /patches');
  const patch = await create('Gain', sources);
  process.stdout.write(`patch ${patch._id} (${patch.seoName}), github ${JSON.stringify(patch.patch.github)}\n`);

  step('PUT /builds/:id (the compiler)');
  let started = Date.now();
  const built = await call('PUT', `/builds/${patch._id}`);
  assert.strictEqual(built.status, 200, JSON.stringify(built.body));
  assert.strictEqual(built.body.success, true, `${built.body.message}\n${built.body.stdout}\n${built.body.stderr}`);
  assert.deepStrictEqual(Object.keys(built.body).sort(), [ 'message', 'status', 'stderr', 'stdout', 'success' ]);
  assert.strictEqual(built.body.message, 'Compilation succeeded.');
  process.stdout.write(`success in ${Date.now() - started} ms\n`);

  step('GET /patch/:id has the build flags');
  const info = await call('GET', `/patch/${patch._id}`);
  assert.strictEqual(info.body.result.sysExAvailable, true);
  assert.strictEqual(info.body.result.jsAvailable, true);

  step('GET /builds/:id: a well-formed .syx');
  const syx = await call('GET', `/builds/${patch._id}?format=sysex&download=1`);
  assert.strictEqual(syx.status, 200);
  assert.strictEqual(syx.headers.get('content-disposition'), `attachment; filename=${patch.seoName}.syx`);
  fs.writeFileSync(path.join(out, 'patch.syx'), syx.buffer);
  const parsed = check(syx.buffer);
  assert.ok(parsed.size >= 1024, `the binary is only ${parsed.size} bytes`);
  process.stdout.write(`.syx ${syx.buffer.length} bytes: ${JSON.stringify(parsed)}\n`);

  step('GET /builds/:id?format=js: the web build');
  const js = await call('GET', `/builds/${patch._id}?format=js&download=0`);
  assert.strictEqual(js.status, 200);
  assert.ok(js.buffer.length > 1000, `web build is ${js.buffer.length} bytes`);
  fs.writeFileSync(path.join(out, 'patch.min.js'), js.buffer);

  step('a syntax error: HTTP 200, success:false, the compiler error');
  const broken = sources.map(([ name, content ]) =>
    [ name, name === 'GainPatch.hpp' ? Buffer.from(content.toString('utf8').replace('public:', 'public: int x = ;')) : content ]);
  const bad = await create('Gain Broken', broken);
  started = Date.now();
  const failed = await call('PUT', `/builds/${bad._id}`);
  assert.strictEqual(failed.status, 200, JSON.stringify(failed.body));
  assert.strictEqual(failed.body.success, false);
  assert.strictEqual(failed.body.message, 'Compilation failed.');
  assert.match(failed.body.stderr, /GainPatch\.hpp:\d+:\d+: error/);
  const badInfo = await call('GET', `/patch/${bad._id}`);
  assert.strictEqual(badInfo.body.result.sysExAvailable, false);
  process.stdout.write(`success:false in ${Date.now() - started} ms\n`);

  process.stdout.write('OK\n');
};

main().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.stderr.write('\n');
  process.exit(1);
});
