// POST /compositions/:id/build against a stand-in compiler: the sources of each box are read from the library, the
// compiler is called with the descriptor and those sources only, and the result is stored as a patch of the owner.
// A box with no source is an error that names the box. Offline; the real compiler is ci/full.d/78-composition-build.sh.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const b64 = text => Buffer.from(text).toString('base64');
const SYX = Buffer.from([ 0xf0, 0x7d, 0x00, 0x10, 0, 0, 0, 0, 0, 0xf7 ]);
const ok = () => ({
  status: 200,
  body: {
    success: true, message: 'Compilation succeeded.', status: 200, stdout: 'OWL2: patch.syx 10 bytes\n', stderr: '',
    outputs: { sysex: { name: 'patch.syx', size: SYX.length, content: SYX.toString('base64') }, web: { name: 'patch.js', size: 9, content: b64('var a=1;\n') } },
    compiler: { platform: 'OWL2', image: 'owlprogram:test', commit: 'abc1234' },
  },
});

let stub;
let api;
let alice;
let bob;

const startStub = async () => {
  const s = { requests: [], reply: ok };
  s.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      s.requests.push({ method: req.method, url: req.url, body: text ? JSON.parse(text) : undefined });
      const { status, body, headers = {} } = s.reply();
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise(resolve => s.server.listen(0, '127.0.0.1', resolve));
  s.url = `http://127.0.0.1:${s.server.address().port}`;
  s.close = () => new Promise(resolve => {
    s.server.closeAllConnections();
    s.server.close(resolve);
  });
  return s;
};

beforeAll(async () => {
  stub = await startStub();
  api = await startApi({ env: { COMPOSITION_ENABLED: '1', COMPILER_URL: stub.url, COMPILER_URL_OWL3: stub.url, COMPILE_TIMEOUT: '180' } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(async () => {
  await api.close();
  await stub.close();
});
beforeEach(async () => {
  stub.requests.length = 0;
  stub.reply = ok;
  await api.collection.remove({});
  await api.db.get('compositions').remove({});
  await api.db.get('builds').remove({});
});

// A library patch whose files the API stores under UPLOAD_PATH/<id>/; `files: null` leaves it with no source.
const addPatch = async (name, files, overrides = {}) => {
  const doc = await api.collection.insert(patchFixture({ name, seoName: name, author: { wordpressId: 7 }, published: true, ...overrides }));
  const id = String(doc._id);
  if (files) {
    fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
    Object.entries(files).forEach(([ file, content ]) => fs.writeFileSync(path.join(api.uploadsDir, id, file), content));
    await api.collection.update({ _id: doc._id }, { $set: { github: Object.keys(files).map(file => `/api/patch/${id}/files/${file}`) } });
  }
  return id;
};

const box = (id, language = 'cpp') => ({ id, language, inputs: 2, outputs: 2, inPlace: true, parameters: [ { name: 'Gain', min: 0, max: 1, default: 0.5, unit: '' } ] });
const descriptor = (...ids) => ({
  version: 1,
  frame: { inputs: 2, outputs: 2, blockSize: 64, sampleRate: 48000, controls: [ { id: 'A', name: 'Drive' }, { id: 'AB', name: 'Mix' } ] },
  chain: ids.map(id => box(id)),
  assignments: [
    { control: 'A', targets: [ { box: ids[0], parameter: 'Gain', scale: 1, offset: 0 } ] },
    { control: 'AB', targets: [ { box: ids[ids.length - 1], parameter: 'Gain', scale: 1, offset: 0 } ] },
  ],
});

const save = async (patchIds, { name = 'My chain', cookie = alice } = {}) => {
  const ids = Object.keys(patchIds);
  const boxes = {};
  ids.forEach(id => { boxes[id] = { patchId: patchIds[id], seoName: id, name: `Patch ${id}` }; });
  const created = await api.request('POST', '/compositions', { cookie, body: { name, descriptor: descriptor(...ids), boxes } });
  expect(created.status).toBe(201);
  return created.body.result.id;
};
const build = (id, { cookie = alice, body } = {}) => api.request('POST', `/compositions/${id}/build`, { cookie, body });

describe('POST /compositions/:id/build', () => {
  it('is for the signed-in owner only, and needs X-Requested-With', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    expect((await build(id, { cookie: '' })).status).toBe(401);
    expect((await build(id, { cookie: bob })).status).toBe(404);
    expect((await api.request('POST', `/compositions/${id}/build`, { cookie: alice, csrf: false })).status).toBe(403);
    expect((await build('not-an-id')).status).toBe(404);
    expect(stub.requests).toHaveLength(0);
  });

  it('calls the compiler with the descriptor and the sources of each box, and nothing else', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};', 'Curve.h': '// curve' });
    const delay = await addPatch('Delay', { 'DelayPatch.hpp': 'class DelayPatch {};' });
    const id = await save({ clip, delay });
    const { status, body } = await build(id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, message: 'Compilation succeeded.', status: 200, stdout: 'OWL2: patch.syx 10 bytes\n' });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'POST', url: '/compile' });
    expect(stub.requests[0].body).toEqual({
      name: 'My chain',
      compilationType: 'composition',
      descriptor: descriptor('clip', 'delay'),
      boxes: {
        clip: { main: 'ClipPatch.hpp', files: [ { name: 'ClipPatch.hpp', content: b64('class ClipPatch {};') }, { name: 'Curve.h', content: b64('// curve') } ] },
        delay: { main: 'DelayPatch.hpp', files: [ { name: 'DelayPatch.hpp', content: b64('class DelayPatch {};') } ] },
      },
      targets: [ 'sysex', 'web' ],
      platform: 'OWL2',
    });
  });

  it('stores the build as a private patch of the owner that loads and previews like any other', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    const { body } = await build(id);
    expect(body.seoName).toBe('My_chain');
    const patch = (await api.request('GET', `/patch/${body.patchId}`, { cookie: alice })).body.result;
    expect(patch).toMatchObject({
      name: 'My chain', seoName: 'My_chain', published: false, inputs: 2, outputs: 2, sysExAvailable: true, jsAvailable: true,
      parameters: [ { id: 0, name: 'Drive', io: 'input', type: 'float' }, { id: 9, name: 'Mix', io: 'input', type: 'float' } ],
    });
    expect(patch.published).toBe(false);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'My_chain.syx'))).toEqual(SYX);
    expect(fs.readFileSync(path.join(api.dirs.js, 'My_chain.min.js'), 'utf8')).toBe('var a=1;\n');
    const download = await api.request('GET', `/builds/${body.patchId}?format=sysex`);
    expect(download.status).toBe(200);
    const js = await api.request('GET', `/builds/${body.patchId}?format=js&download=0`);
    expect(js.body).toBe('var a=1;\n');
    expect(patch.builds.OWL2).toMatchObject({ compilerImage: 'owlprogram:test' });
    const saved = (await api.request('GET', `/compositions/${id}`, { cookie: alice })).body.result;
    expect(saved.built).toMatchObject({ patchId: body.patchId, seoName: 'My_chain' });
  });

  it('builds again into the same patch', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    const first = (await build(id)).body;
    const second = (await build(id)).body;
    expect(second.patchId).toBe(first.patchId);
    expect((await api.collection.find({ name: 'My chain' })).length).toBe(1);
  });

  it('makes one patch when the same composition is built twice at once', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    const other = await save({ clip }, { name: 'Other chain' });
    stub.reply = ok;
    const responses = await Promise.all([ build(id), build(id), build(id), build(other) ]);
    responses.forEach(response => expect(response.status).toBe(200));
    const [ a, b, c, o ] = responses.map(response => response.body);
    expect([ a.success, b.success, c.success, o.success ]).toEqual([ true, true, true, true ]);
    expect(b.patchId).toBe(a.patchId);
    expect(c.patchId).toBe(a.patchId);
    expect(o.patchId).not.toBe(a.patchId);
    expect((await api.collection.find({ name: 'My chain' })).length).toBe(1);
    const saved = (await api.request('GET', `/compositions/${id}`, { cookie: alice })).body.result;
    expect(saved.built).toMatchObject({ patchId: a.patchId, seoName: a.seoName });
  });

  it('builds the next request after a build that failed', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    let calls = 0;
    stub.reply = () => (++calls === 1 ? { status: 503, headers: { 'Retry-After': '1' }, body: { success: false, message: 'busy' } } : ok());
    const [ first, second ] = await Promise.all([ build(id), build(id) ]);
    expect(first.status).toBe(503);
    expect(second.status).toBe(200);
    expect(second.body.success).toBe(true);
  });

  it('gives the built patch another name when the composition name is taken', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    await addPatch('My chain', null);
    const id = await save({ clip });
    const { body } = await build(id);
    expect(body.success).toBe(true);
    expect(body.seoName).toMatch(/^My_chain_\w+_$/);
  });

  it('names the box whose library patch has no source, and does not call the compiler', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const bare = await addPatch('Bare', null);
    const id = await save({ clip, bare });
    const { status, body } = await build(id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: false, message: 'Compilation failed.', status: 200 });
    expect(body.errors).toEqual([ { box: 'bare', message: 'Box "bare" (patch "Patch bare"): No source code available for this patch.' } ]);
    expect(body.stderr).toBe('Box "bare" (patch "Patch bare"): No source code available for this patch.\n');
    expect(stub.requests).toHaveLength(0);
    expect((await api.collection.find({ name: 'My chain' })).length).toBe(0);
  });

  it('names every box that cannot be built: a patch gone from the library, one the user cannot read', async () => {
    const gone = 'f'.repeat(24);
    const secret = await addPatch('Secret', { 'SecretPatch.hpp': 'class SecretPatch {};' }, { published: false, author: { wordpressId: 8 } });
    const id = await save({ gone, secret });
    const { body } = await build(id);
    expect(body.success).toBe(false);
    expect(body.errors.map(e => e.box)).toEqual([ 'gone', 'secret' ]);
    expect(body.errors[0].message).toBe('Box "gone" (patch "Patch gone"): the patch is not in the library any more.');
    expect(body.errors[1].message).toBe('Box "secret" (patch "Patch secret"): you cannot read the source of this patch.');
    expect(stub.requests).toHaveLength(0);
  });

  describe('a box whose source does not compile', () => {
    const failing = () => ({
      status: 200,
      body: {
        success: false, message: 'Compilation failed.', status: 200, outputs: {}, stdout: 'make: noise\n',
        stderr: 'sysex: box "clip" does not compile:\nsrc/ClipPatch.hpp:3:5: error: x\nERROR: Patch build failed (compose exit code 1).\n',
        boxErrors: [ { box: 'clip', errors: [ "ClipPatch.hpp:3:5: error: 'gain' was not declared in this scope\n    3 |   gain = 1;\n      |   ^~~~" ] } ],
      },
    });

    it('names the fx and gives only its compiler errors, for the device and the web build', async () => {
      stub.reply = failing;
      const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
      const fine = await addPatch('Fine', { 'FinePatch.hpp': 'class FinePatch {};' });
      const id = await save({ clip, fine });
      for (const platform of [ 'OWL2', 'OWL3' ]) {
        const { status, body } = await build(id, { body: { platform } });
        expect(status).toBe(200);
        expect(body).toMatchObject({ success: false, message: 'Compilation failed.', status: 200, stdout: '' });
        const message = 'Box "clip" (patch "Patch clip"): the source does not compile.\n' +
          "ClipPatch.hpp:3:5: error: 'gain' was not declared in this scope\n    3 |   gain = 1;\n      |   ^~~~";
        expect(body.errors).toEqual([ {
          box: 'clip', patch: 'Patch clip', message, diagnostics: [ message.split('\n').slice(1).join('\n') ],
        } ]);
        expect(body.stderr).toBe(`${message}\n`);
        expect(JSON.stringify(body)).not.toMatch(/make:|\/job|Patch build failed/);
      }
      expect((await api.collection.find({ name: 'My chain' })).length).toBe(0);
    });

    it('shows the compiler\'s own message when the failure is in no box', async () => {
      stub.reply = () => ({ status: 200, body: { success: false, message: 'Compilation failed.', stdout: '', stderr: 'sysex: the build failed:\nboom\n', boxErrors: [ { box: 'other', errors: [ 'x' ] } ] } });
      const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
      const { body } = await build(await save({ clip }));
      expect(body.success).toBe(false);
      expect(body.errors).toBeUndefined();
      expect(body.stderr).toBe('sysex: the build failed:\nboom\n');
    });
  });

  it('sends a Faust box with its .dsp as the main file', async () => {
    const gain = await addPatch('Gain', { 'Wrapper.hpp': '// wrapper', 'Gain.dsp': 'process = _;' }, { compilationType: 'faust' });
    const id = await save({ gain });
    await build(id);
    expect(stub.requests[0].body.boxes.gain.main).toBe('Gain.dsp');
  });

  it('shows the compiler\'s error for a language it cannot compose, and stores nothing', async () => {
    stub.reply = () => ({ status: 200, body: { success: false, message: 'Compilation failed.', stdout: '', stderr: 'compose: language "pd" is not supported in a composition: the Heavy export\n', outputs: {} } });
    const pd = await addPatch('Pd', { 'Pd.pd': '#N canvas;' }, { compilationType: 'pd' });
    const id = await save({ pd });
    const { status, body } = await build(id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: false, message: 'Compilation failed.', stderr: 'compose: language "pd" is not supported in a composition: the Heavy export\n' });
    expect((await api.collection.find({ name: 'My chain' })).length).toBe(0);
  });

  it('builds OWL3 on its own, without the web build', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    stub.reply = () => ({ status: 200, body: { success: true, message: 'ok', stdout: '', stderr: '', outputs: { sysex: { name: 'patch.syx', size: 10, content: SYX.toString('base64') } } } });
    const { body } = await build(id, { body: { platform: 'OWL3' } });
    expect(body.success).toBe(true);
    expect(stub.requests[0].body).toMatchObject({ targets: [ 'sysex' ], platform: 'OWL3' });
    expect(fs.existsSync(path.join(api.dirs.sysex, 'My_chain.owl3.syx'))).toBe(true);
    expect((await build(id, { body: { platform: 'OWL9' } })).status).toBe(400);
  });

  it('answers 503 with Retry-After when the compiler is busy', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    stub.reply = () => ({ status: 503, headers: { 'Retry-After': '10' }, body: { success: false, message: 'busy' } });
    const response = await build(id);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('10');
  });

  it('does not keep a patch when the compiler returns no web build', async () => {
    const clip = await addPatch('Clip', { 'ClipPatch.hpp': 'class ClipPatch {};' });
    const id = await save({ clip });
    stub.reply = () => ({ status: 200, body: { success: true, message: 'ok', stdout: '', stderr: '', outputs: { sysex: { name: 'patch.syx', size: 10, content: SYX.toString('base64') } } } });
    const { body } = await build(id);
    expect(body.success).toBe(false);
    expect(body.stderr).toContain('The compiler returned no web build.');
    expect((await api.collection.find({ name: 'My chain' })).length).toBe(0);
  });
});
