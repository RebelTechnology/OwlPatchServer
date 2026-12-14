'use strict';
// A saved composition built through the real compiler (ci/full.d/79-composition-api.sh starts everything): two C++ fx
// uploaded and saved as library patches, a series composition of them saved with POST /compositions, then
// POST /compositions/:id/build. The built patch's .syx and web build are read back for the script to check. A
// composition with a box whose patch has no source must say which box.
//
// Environment: API_URL, MONGO_URL, SESSION_SECRET, API_DIR, FIXTURE_DIR (composition/test/fixtures),
// SYX_CHECK (compiler/test/syx.js), OUT_DIR (where the builds go).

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
  const fixtures = env('FIXTURE_DIR');
  const out = env('OUT_DIR');
  const { check } = require(env('SYX_CHECK'));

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

  const libraryPatch = async (name, dir) => {
    const files = fs.readdirSync(path.join(fixtures, 'boxes', dir)).filter(f => /\.(h|hpp|cpp)$/.test(f));
    const form = new FormData();
    files.forEach(f => form.append('files', new Blob([ fs.readFileSync(path.join(fixtures, 'boxes', dir, f)) ]), f));
    const uploaded = await call('POST', '/uploads', { form });
    assert.strictEqual(uploaded.status, 200, JSON.stringify(uploaded.body));
    const main = files.find(f => f === `${dir}.hpp`) || files[0];
    const created = await call('POST', '/patches', {
      json: {
        fileUploadToken: uploaded.body.fileUploadToken,
        patch: {
          name, compilationType: 'cpp', inputs: 2, outputs: 2, published: false,
          github: [ main, ...files.filter(f => f !== main) ].map(f => uploaded.body.files.find(u => u.path.endsWith('/' + f)).path),
        },
      },
    });
    assert.strictEqual(created.status, 200, JSON.stringify(created.body));
    return created.body;
  };

  step('two fx in the library');
  const clip = await libraryPatch('Soft clip', 'SoftClipFx');
  const lowpass = await libraryPatch('One pole', 'OnePoleFx');
  const bare = await call('POST', '/patches', { json: { patch: { name: 'No source', compilationType: 'cpp', inputs: 2, outputs: 2, published: false } } });
  assert.strictEqual(bare.status, 200, JSON.stringify(bare.body));

  const descriptor = JSON.parse(fs.readFileSync(path.join(fixtures, 'descriptors', 'clip-lowpass.json'), 'utf8'));
  const ref = (patch, name) => ({ patchId: patch._id, seoName: patch.seoName, name });

  step('POST /compositions');
  const saved = await call('POST', '/compositions', {
    json: { name: 'Gain chain', descriptor, boxes: { clip: ref(clip, 'Soft clip'), lowpass: ref(lowpass, 'One pole') } },
  });
  assert.strictEqual(saved.status, 201, JSON.stringify(saved.body));
  const id = saved.body.result.id;

  step('POST /compositions/:id/build (the compiler)');
  const started = Date.now();
  const built = await call('POST', `/compositions/${id}/build`);
  assert.strictEqual(built.status, 200, JSON.stringify(built.body));
  assert.strictEqual(built.body.success, true, `${built.body.message}\n${built.body.stdout}\n${built.body.stderr}`);
  process.stdout.write(`success in ${Date.now() - started} ms: ${built.body.stdout.trim().split('\n').slice(-2).join('; ')}\n`);

  step('the built patch is a patch of the user\'s, with a device and a web build');
  const info = await call('GET', `/patch/${built.body.patchId}`);
  assert.strictEqual(info.status, 200);
  assert.strictEqual(info.body.result.published, false);
  assert.strictEqual(info.body.result.sysExAvailable, true);
  assert.strictEqual(info.body.result.jsAvailable, true);
  assert.deepStrictEqual(info.body.result.parameters.map(p => p.name), [ 'Cutoff', 'Drive' ]);
  const syx = await call('GET', `/builds/${built.body.patchId}?format=sysex&download=1`);
  assert.strictEqual(syx.status, 200);
  check(syx.buffer);
  fs.writeFileSync(path.join(out, 'composition.syx'), syx.buffer);
  const js = await call('GET', `/builds/${built.body.patchId}?format=js&download=0`);
  assert.strictEqual(js.status, 200);
  fs.writeFileSync(path.join(out, 'composition.js'), js.buffer);
  const reopened = await call('GET', `/compositions/${id}`);
  assert.strictEqual(reopened.body.result.built.patchId, built.body.patchId);

  step('a box whose patch has no source is named');
  const noSource = await call('POST', '/compositions', {
    json: { name: 'Broken chain', descriptor, boxes: { clip: ref(clip, 'Soft clip'), lowpass: ref(bare.body, 'No source') } },
  });
  const failed = await call('POST', `/compositions/${noSource.body.result.id}/build`);
  assert.strictEqual(failed.status, 200, JSON.stringify(failed.body));
  assert.strictEqual(failed.body.success, false);
  assert.deepStrictEqual(failed.body.errors.map(e => e.box), [ 'lowpass' ]);
  assert.match(failed.body.errors[0].message, /^Box "lowpass" \(patch "No source"\): No source code available/);

  process.stdout.write('OK\n');
};

main().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.stderr.write('\n');
  process.exit(1);
});
