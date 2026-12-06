'use strict';
// Seeds the preview patches (test/preview/patches.js) into the running API and compiles each one
// through the real compiler, so every patch page has a .syx (the device Load/Run control) and a
// .min.js web build (the Play-tab preview). Used by test/hw-sample.sh and ci/full.d/73-preview.sh,
// which bring up Mongo, the compiler (no network, reached through api/test/int/exec-bridge.js) and
// the API first. Follows the same create+build path as api/test/int/compile-int.js: a user and a
// session straight in Mongo, then POST /uploads, POST /patches and PUT /builds/:id over HTTP.
//
//   API_URL=... MONGO_URL=... SESSION_SECRET=... API_DIR=... node test/preview/seed-and-build.js [out.json]
//
// On success it writes, to the optional output file (default stdout), a JSON array of
// { key, id, seoName, name, compilationType, built, paramNames, web, description } and prints a
// one-line summary per patch to stderr. A compile that fails is reported and makes the run fail:
// these are known-good fixtures, so a failure is a real regression.

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { patches, fixtureDir } = require('./patches');

const env = name => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
};

const log = text => process.stderr.write(text + '\n');

const main = async () => {
  const api = env('API_URL');
  const secret = env('SESSION_SECRET');
  const apiDir = env('API_DIR');
  const outFile = process.argv[2];

  // An admin user and a session, so PUT /builds/:id is authorised for every patch.
  const { MongoClient } = require(require.resolve('mongodb', { paths: [ apiDir ] }));
  const db = await MongoClient.connect(env('MONGO_URL'));
  const wpUserId = 4242;
  await db.collection('users').insertOne({
    wpUserId,
    displayName: 'Preview Seeder',
    isAdmin: true,
    identities: [],
    createdAt: new Date(),
  });
  const sid = crypto.randomBytes(24).toString('base64url');
  const now = new Date();
  await db.collection('sessions').insertOne({
    sidHash: crypto.createHmac('sha256', secret).update(sid).digest('hex'),
    userId: null, // set below once we know the inserted id
    createdAt: now,
    lastSeen: now,
  });
  // monk/compile-int store the user's id; look it up and point the session at it.
  const user = await db.collection('users').findOne({ wpUserId });
  await db.collection('sessions').updateOne(
    { sidHash: crypto.createHmac('sha256', secret).update(sid).digest('hex') },
    { $set: { userId: String(user._id) } }
  );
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
    } catch (e) { /* not JSON */ }
    return { status: response.status, body: parsed, buffer };
  };

  const upload = async files => {
    const form = new FormData();
    files.forEach(([ name, content ]) => form.append('files', new Blob([ content ]), name));
    const { status, body } = await call('POST', '/uploads', { form });
    assert.strictEqual(status, 200, `upload: HTTP ${status} ${JSON.stringify(body)}`);
    body.files.forEach(f => assert.strictEqual(f.err, false, f.msg));
    return body;
  };

  const results = [];
  for (const p of patches) {
    const files = p.files.map(rel => [ path.basename(rel), fs.readFileSync(path.join(fixtureDir, rel)) ]);
    const uploaded = await upload(files);
    const create = {
      fileUploadToken: uploaded.fileUploadToken,
      patch: {
        name: p.name,
        compilationType: p.compilationType,
        inputs: p.inputs,
        outputs: p.outputs,
        parameters: p.parameters,
        github: uploaded.files.map(f => f.path),
        // No `author`: with POLICY_STRICT_AUTHOR off the session user (the admin wpUserId above)
        // becomes the author, so the admin session may build it. Created private: POST refuses
        // published:true (issue33); the patch is published below straight in Mongo once built:
        // these fixtures are not meant to pass the DEL10 checks (some have no named parameters).
        published: false,
        description: p.description || 'Preview fixture patch.',
        instructions: 'Seeded preview patch; see test/hw-sample.md.',
      },
    };
    const created = await call('POST', '/patches', { json: create });
    assert.strictEqual(created.status, 200, `create ${p.key}: HTTP ${created.status} ${JSON.stringify(created.body)}`);
    const patch = created.body;

    // Build the .syx (the web build is produced alongside it by the compiler).
    const built = await call('PUT', `/builds/${patch._id}`);
    assert.strictEqual(built.status, 200, `build ${p.key}: HTTP ${built.status} ${JSON.stringify(built.body)}`);
    if (built.body.success !== true) {
      throw new Error(`build ${p.key} (${p.name}) failed: ${built.body.message}\n${(built.body.stdout || '') + (built.body.stderr || '')}`.slice(0, 2000));
    }

    const info = await call('GET', `/patch/${patch._id}`);
    const r = info.body.result;
    assert.strictEqual(r.sysExAvailable, true, `${p.key}: no .syx after build`);
    assert.strictEqual(r.jsAvailable, true, `${p.key}: no web build after build`);

    results.push({
      key: p.key,
      id: String(patch._id),
      seoName: patch.seoName,
      name: p.name,
      compilationType: p.compilationType,
      built: true,
      paramNames: p.paramNames || [],
      web: p.web || {},
      description: p.description || '',
    });
    log(`${p.key}: ${p.name} (${patch.seoName}) built, .syx and web build stored`);
  }

  // Publish the built fixtures in Mongo (the API's publish checks apply to PUT, not to this seeding).
  const pub = await MongoClient.connect(env('MONGO_URL'));
  const { ObjectId } = require(require.resolve('mongodb', { paths: [ apiDir ] }));
  await pub.collection('patches').updateMany({ _id: { $in: results.map(r => new ObjectId(r.id)) } }, { $set: { published: true } });
  // The author test user (4243, test/preview/oidc-wrapper.js) owns three of the fixtures, the admin (4242) the rest, a
  // plain user (4244) none, so owner-only behaviour can be tried with each (issue97).
  const handedOver = results.filter(r => [ 'cpp', 'faust', 'pd' ].includes(r.key)).map(r => new ObjectId(r.id));
  await pub.collection('patches').updateMany({ _id: { $in: handedOver } }, { $set: { 'author.wordpressId': 4243, 'author.name': 'Preview Author' } });
  await pub.close();

  const out = JSON.stringify(results, null, 2) + '\n';
  if (outFile) {
    fs.writeFileSync(outFile, out);
    log(`wrote ${results.length} patches to ${outFile}`);
  } else {
    process.stdout.write(out);
  }
};

main().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.stderr.write('\n');
  process.exit(1);
});
