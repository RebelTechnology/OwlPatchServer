// Builds per platform (DEL9): the build record {compiledAt, compilerImage, compilerCommit} and failed attempts
// {failedAt, compilerImage, log} kept per patch and platform, the last good build surviving a failed compile,
// and who sees what. The compiler services are stubs on 127.0.0.1, one per platform.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const IMAGE2 = 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl2@sha256:7d6eb683ac27b7ced76355357763a9bdb8697c0b9a7fbd5a970db756ff7eeb0f';
const IMAGE3 = 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl3@sha256:31bd85531fe4b3d7e5a4dc7fd91514ad4842c9fb249dab3b8d9ca132820f7aa5';
const COMMIT = 'a17e2531b3f507dafebb632c3760f0ee5ed0f21d';
const LEGACY_IMAGE = 'ghcr.io/rebeltechnology/owlprogram:owl2@sha256:1feb17cd1283b4219f9b525025edb5824d4512971199e7fb00f8f1bdc285cd2d';

const startStub = async platform => {
  const stub = { platform, requests: [], reply: null };
  stub.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      stub.requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const { status = 200, body } = stub.reply();
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise(resolve => stub.server.listen(0, '127.0.0.1', resolve));
  stub.url = `http://127.0.0.1:${stub.server.address().port}`;
  stub.close = () => new Promise(resolve => {
    stub.server.closeAllConnections();
    stub.server.close(resolve);
  });
  return stub;
};

const syx = text => Buffer.from([ 0xf0, 0x7d, 0x00, 0x10, ...Buffer.from(text), 0xf7 ]);
const answer = (stub, bytes = syx('one')) => {
  const outputs = { sysex: { name: 'patch.syx', size: bytes.length, content: bytes.toString('base64') } };
  if (stub.platform === 'OWL2') {
    outputs.web = { name: 'patch.min.js', size: 1, content: Buffer.from('1').toString('base64') };
  }
  return { body: { success: true, message: 'Compilation succeeded.', status: 200, stdout: 'ok\n', stderr: '', outputs,
    compiler: { platform: stub.platform, image: stub.platform === 'OWL2' ? IMAGE2 : IMAGE3, commit: COMMIT } } };
};
const failure = (stub, stderr = 'GainPatch.hpp:1:1: error: nope\n') => ({
  body: { success: false, message: 'Compilation failed.', status: 200, stdout: 'make sysex\n', stderr, outputs: {},
    compiler: { platform: stub.platform, image: stub.platform === 'OWL2' ? IMAGE2 : IMAGE3, commit: COMMIT } } });

let owl2;
let owl3;
let api;
let alice;
let bob;
let admin;

beforeAll(async () => {
  owl2 = await startStub('OWL2');
  owl3 = await startStub('OWL3');
  api = await startApi({ env: { COMPILER_URL: owl2.url, COMPILER_URL_OWL3: owl3.url, COMPILE_TIMEOUT: '180' } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 9, admin: true });
});
afterAll(async () => {
  await api.close();
  await owl2.close();
  await owl3.close();
});
beforeEach(() => {
  owl2.requests.length = 0;
  owl3.requests.length = 0;
  owl2.reply = () => answer(owl2);
  owl3.reply = () => answer(owl3);
  api.collection.remove({});
  api.db.get('builds').remove({});
  fs.readdirSync(api.dirs.sysex).forEach(f => fs.rmSync(path.join(api.dirs.sysex, f)));
});

const addPatch = async () => {
  const doc = await api.collection.insert(patchFixture({ name: 'Gain', seoName: 'Gain', author: { wordpressId: 7 } }));
  const id = String(doc._id);
  fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
  fs.writeFileSync(path.join(api.uploadsDir, id, 'GainPatch.hpp'), 'class GainPatch {};');
  await api.collection.update({ _id: doc._id }, { $set: { github: [ `/api/patch/${id}/files/GainPatch.hpp` ] } });
  return id;
};
const compile = (id, platform, cookie = alice) =>
  api.request('PUT', `/builds/${id}`, { cookie, body: platform ? { platform } : {} });
const patchAs = async (id, cookie) => (await api.request('GET', `/patch/${id}`, cookie ? { cookie } : {})).body.result;

describe('build records', () => {
  it('records the compiler of an OWL2 build and shows it with the last good build, to anyone', async () => {
    const id = await addPatch();
    expect((await compile(id)).body.success).toBe(true);
    expect(owl2.requests[0]).toMatchObject({ platform: 'OWL2', targets: [ 'sysex', 'web' ] });
    const stored = await api.db.get('builds').findOne({ patchId: id, platform: 'OWL2' });
    expect(stored.build).toMatchObject({ compilerImage: IMAGE2, compilerCommit: COMMIT });
    expect(stored.build.compiledAt).toBeInstanceOf(Date);

    const seen = await patchAs(id); // anonymous
    expect(seen.builds.OWL2).toMatchObject({ compilerImage: IMAGE2, compilerCommit: COMMIT, compiler: 'OwlProgram v24.1' });
    expect(new Date(seen.builds.OWL2.compiledAt).getTime()).toBeGreaterThan(Date.now() - 60000);
    expect(seen.builds.OWL3).toBeUndefined();
    expect(seen).toMatchObject({ sysExAvailable: true });
    expect(seen).not.toHaveProperty('buildFailures');
  });

  it('counts an existing <seoName>.syx with no record as an OWL2 build with the old pinned image', async () => {
    const id = await addPatch();
    fs.writeFileSync(path.join(api.dirs.sysex, 'Gain.syx'), syx('old'));
    const seen = await patchAs(id);
    expect(seen.builds.OWL2).toMatchObject({ compilerImage: LEGACY_IMAGE, compilerCommit: 'e7f70b5083b2c39b8bb5c32046d2cce0623050e9', legacy: true, compiler: 'OwlProgram e7f70b5' });
    expect(Number.isNaN(new Date(seen.builds.OWL2.compiledAt).getTime())).toBe(false);
    expect(await api.db.get('builds').find({})).toEqual([]); // read-time default, nothing written
  });

  it('a failed compile keeps the last good build and its record, and is recorded with the log', async () => {
    const id = await addPatch();
    await compile(id);
    const good = fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'));
    const before = (await patchAs(id)).builds.OWL2;

    owl2.reply = () => failure(owl2);
    const { status, body } = await compile(id);
    expect(status).toBe(200);
    expect(body.success).toBe(false);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'))).toEqual(good);
    expect(fs.readdirSync(api.dirs.sysex)).toEqual([ 'Gain.syx' ]);

    const stored = await api.db.get('builds').findOne({ patchId: id, platform: 'OWL2' });
    expect(stored.failures).toHaveLength(1);
    expect(stored.failures[0]).toMatchObject({ compilerImage: IMAGE2, log: 'make sysex\nGainPatch.hpp:1:1: error: nope\n' });
    expect(stored.failures[0].failedAt).toBeInstanceOf(Date);

    // Anonymous users and other users see the last good build and no failure.
    for (const cookie of [ undefined, bob ]) {
      const seen = await patchAs(id, cookie);
      expect(seen.builds.OWL2).toEqual(before);
      expect(seen).not.toHaveProperty('buildFailures');
      expect(JSON.stringify(seen)).not.toContain('error: nope');
    }
    // The author and an admin see the latest failure with its log.
    for (const cookie of [ alice, admin ]) {
      const seen = await patchAs(id, cookie);
      expect(seen.builds.OWL2).toEqual(before);
      expect(seen.buildFailures.OWL2).toMatchObject({ compilerImage: IMAGE2, compiler: 'OwlProgram v24.1', log: 'make sysex\nGainPatch.hpp:1:1: error: nope\n' });
    }
    // The download still serves the last good build.
    expect((await api.request('GET', `/builds/${id}?format=sysex`)).status).toBe(200);
  });

  it('a later successful build supersedes the failure', async () => {
    const id = await addPatch();
    owl2.reply = () => failure(owl2);
    await compile(id);
    expect(Object.keys((await patchAs(id, alice)).builds)).toEqual([]); // nothing good yet
    expect((await patchAs(id, alice)).buildFailures.OWL2.log).toMatch(/nope/);
    owl2.reply = () => answer(owl2);
    await compile(id);
    const seen = await patchAs(id, alice);
    expect(seen.builds.OWL2).toBeTruthy();
    expect(seen.buildFailures).toEqual({});
  });

  it('an answer that lacks an output is a failure and replaces nothing', async () => {
    const id = await addPatch();
    await compile(id);
    const good = fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'));
    owl2.reply = () => {
      const r = answer(owl2, syx('new'));
      delete r.body.outputs.web;
      return r;
    };
    const { body } = await compile(id);
    expect(body.success).toBe(false);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'))).toEqual(good);
    expect((await patchAs(id, alice)).buildFailures.OWL2.log).toMatch(/no web build/);
  });

  it('keeps the last five failures', async () => {
    const id = await addPatch();
    for (let i = 0; i < 7; i++) {
      owl2.reply = () => failure(owl2, `error ${i}\n`);
      await compile(id);
    }
    const stored = await api.db.get('builds').findOne({ patchId: id, platform: 'OWL2' });
    expect(stored.failures.map(f => f.log.split('\n')[1])).toEqual([ 'error 2', 'error 3', 'error 4', 'error 5', 'error 6' ]);
  });

  it('a compiler that is busy or down records nothing', async () => {
    const id = await addPatch();
    owl2.reply = () => ({ status: 503, body: { success: false, message: 'busy' } });
    expect((await compile(id)).status).toBe(503);
    expect(await api.db.get('builds').find({})).toEqual([]);
  });

  it('deleting a patch deletes its records', async () => {
    const id = await addPatch();
    await compile(id);
    expect((await api.request('DELETE', `/patch/${id}`, { cookie: alice })).status).toBe(200);
    expect(await api.db.get('builds').find({})).toEqual([]);
  });
});

describe('platforms', () => {
  it('builds OWL3 with its own compiler into <seoName>.owl3.syx, beside the OWL2 build', async () => {
    const id = await addPatch();
    await compile(id);
    owl3.reply = () => answer(owl3, syx('three'));
    expect((await compile(id, 'OWL3')).body.success).toBe(true);
    expect(owl3.requests).toHaveLength(1);
    expect(owl3.requests[0]).toMatchObject({ platform: 'OWL3', targets: [ 'sysex' ] });
    expect(owl2.requests).toHaveLength(1); // only the first compile
    expect(fs.readdirSync(api.dirs.sysex).sort()).toEqual([ 'Gain.owl3.syx', 'Gain.syx' ]);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.owl3.syx'))).toEqual(syx('three'));

    const seen = await patchAs(id);
    expect(seen.builds.OWL3).toMatchObject({ compilerImage: IMAGE3, compilerCommit: COMMIT, compiler: 'OwlProgram v24.1' });
    expect(seen.builds.OWL2.compilerImage).toBe(IMAGE2);

    const three = await api.request('GET', `/builds/${id}?format=sysex&platform=OWL3`);
    expect(three.status).toBe(200);
    expect(three.headers.get('content-disposition')).toBe('attachment; filename=Gain.owl3.syx');
    const two = await api.request('GET', `/builds/${id}?format=sysex`);
    expect(two.headers.get('content-disposition')).toBe('attachment; filename=Gain.syx');
  });

  it('a failed OWL3 compile leaves the OWL2 build and the last OWL3 build alone', async () => {
    const id = await addPatch();
    await compile(id);
    await compile(id, 'OWL3');
    const three = fs.readFileSync(path.join(api.dirs.sysex, 'Gain.owl3.syx'));
    owl3.reply = () => failure(owl3, 'ld: region overflow\n');
    expect((await compile(id, 'OWL3')).body.success).toBe(false);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.owl3.syx'))).toEqual(three);
    const seen = await patchAs(id, alice);
    expect(Object.keys(seen.builds).sort()).toEqual([ 'OWL2', 'OWL3' ]);
    expect(Object.keys(seen.buildFailures)).toEqual([ 'OWL3' ]);
    expect(seen.buildFailures.OWL3.log).toMatch(/region overflow/);
    expect(seen.buildFailures.OWL3.compilerImage).toBe(IMAGE3);
  });

  it('refuses an unknown platform, an OWL3 web or C build, and a download of a platform with no build', async () => {
    const id = await addPatch();
    expect((await compile(id, 'OWL9')).status).toBe(400);
    const web = await api.request('PUT', `/builds/${id}`, { cookie: alice, body: { platform: 'OWL3', format: 'js' } });
    expect(web.body.success).toBe(false);
    expect(owl3.requests).toHaveLength(0);
    expect((await api.request('GET', `/builds/${id}?format=sysex&platform=OWL9`)).status).toBe(400);
    expect((await api.request('GET', `/builds/${id}?format=sysex&platform=OWL3`)).status).toBe(404);
  });

  it('only the author or an admin compiles, for any platform', async () => {
    const id = await addPatch();
    expect((await compile(id, 'OWL3', bob)).status).toBe(401);
    expect((await compile(id, 'OWL3', admin)).body.success).toBe(true);
    expect((await api.request('PUT', `/builds/${id}`, { body: { platform: 'OWL3' } })).status).toBeGreaterThanOrEqual(401);
  });
});
