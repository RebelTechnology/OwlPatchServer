// Building patches through the compiler service: lib/compiler-client.js against a stub compiler on 127.0.0.1,
// and PUT /builds/:id end to end in-process (sources read from UPLOAD_PATH or a stub GitHub, outputs stored
// where GET /builds/:id and the build flags read them). Offline; the real compiler is ci/full.d/72-api-compiler-int.sh.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const apiDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// A stand-in for the compiler service: records each request and answers with `stub.reply(request)`.
const startStub = async () => {
  const stub = {
    requests: [],
    reply: () => ({ status: 200, body: { success: true, message: 'Compilation succeeded.', stdout: '', stderr: '', outputs: {} } }),
  };
  stub.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const request = { method: req.method, url: req.url, headers: req.headers, body: text ? JSON.parse(text) : undefined };
      stub.requests.push(request);
      const { status, body, headers = {}, delayMs = 0 } = await stub.reply(request);
      setTimeout(() => {
        if (res.destroyed) {
          return;
        }
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      }, delayMs);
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

const b64 = text => Buffer.from(text).toString('base64');
const SYX = Buffer.from([ 0xf0, 0x7d, 0x00, 0x10, 0, 0, 0, 0, 0, 0xf7 ]);
const ok = (outputs = { sysex: { name: 'patch.syx', size: SYX.length, content: SYX.toString('base64') }, web: { name: 'patch.min.js', size: 9, content: b64('var a=1;\n') } }) =>
  ({ status: 200, body: { success: true, message: 'Compilation succeeded.', status: 200, stdout: 'Building patch Gain\n', stderr: 'a warning\n', outputs, durationMs: 1234 } });

let stub;
let github;
let api;
let alice;
let bob;
let client;

beforeAll(async () => {
  stub = await startStub();
  github = await startStub();
  api = await startApi({ env: { COMPILER_URL: stub.url, GITHUB_API_URL: github.url, COMPILE_TIMEOUT: '180' } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  client = require('../lib/compiler-client');
});
afterAll(async () => {
  await api.close();
  await stub.close();
  await github.close();
});
beforeEach(() => {
  stub.requests.length = 0;
  github.requests.length = 0;
  stub.reply = () => ok();
  api.collection.remove({});
});

// A patch owned by alice whose files are stored by the API under UPLOAD_PATH/<id>/.
const addPatch = async (overrides = {}, files = { 'GainPatch.hpp': 'class GainPatch {};', 'GainCurve.h': '// curve' }) => {
  const doc = await api.collection.insert(patchFixture({ name: 'Gain', seoName: 'Gain', author: { wordpressId: 7 }, ...overrides }));
  const id = String(doc._id);
  fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
  Object.entries(files).forEach(([ name, content ]) => fs.writeFileSync(path.join(api.uploadsDir, id, name), content));
  if (!overrides.github) {
    await api.collection.update({ _id: doc._id }, { $set: { github: Object.keys(files).map(name => `/api/patch/${id}/files/${name}`) } });
  }
  return id;
};
const compile = (id, opts = {}) => api.request('PUT', `/builds/${id}`, { cookie: alice, ...opts });

describe('the compiler client', () => {
  it('builds the POST /compile body: base64 sources, numbers, parameters as stored', () => {
    const body = client.toRequest(
      { name: 'My Gain', inputs: '1', outputs: 2, parameters: [ { id: '0', name: 'Gain', io: 'input', type: 'float', extra: 'x' }, { id: 80, name: 'Push', io: 'input', type: 'bool' } ] },
      [ { name: 'GainPatch.hpp', content: Buffer.from('class GainPatch {};') } ],
      { compilationType: 'cpp', targets: [ 'sysex', 'web' ] });
    expect(body).toEqual({
      name: 'My Gain',
      compilationType: 'cpp',
      inputs: 1,
      outputs: 2,
      parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' }, { id: 80, name: 'Push', io: 'input', type: 'bool' } ],
      files: [ { name: 'GainPatch.hpp', content: b64('class GainPatch {};') } ],
      targets: [ 'sysex', 'web' ],
    });
  });

  it('leaves out what the patch does not set, so the compiler applies its defaults', () => {
    const body = client.toRequest({ name: 'X' }, [ { name: 'X.hpp', content: Buffer.from('') } ], { compilationType: 'cpp' });
    expect(Object.keys(body).sort()).toEqual([ 'compilationType', 'files', 'name', 'parameters' ]);
  });

  it('POSTs JSON to COMPILER_URL/compile and returns the answer with the outputs', async () => {
    const answer = await client.compile({ name: 'X' });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'POST', url: '/compile', body: { name: 'X' } });
    expect(stub.requests[0].headers['content-type']).toBe('application/json');
    expect(answer).toMatchObject({ success: true, stdout: 'Building patch Gain\n', stderr: 'a warning\n' });
    expect(Object.keys(answer.outputs)).toEqual([ 'sysex', 'web' ]);
  });

  it('keeps a compile error as success:false with the compiler output', async () => {
    stub.reply = () => ({ status: 200, body: { success: false, message: 'Compilation failed.', stdout: 'make', stderr: 'GainPatch.hpp:3:5: error: x', outputs: {} } });
    expect(await client.compile({})).toEqual({ success: false, message: 'Compilation failed.', stdout: 'make', stderr: 'GainPatch.hpp:3:5: error: x', outputs: {}, compiler: null });
  });

  it('maps 503 (busy) to a public 503 with a "try again" message and Retry-After', async () => {
    stub.reply = () => ({ status: 503, headers: { 'Retry-After': '30' }, body: { success: false, message: 'busy' } });
    await expect(client.compile({})).rejects.toEqual({ public: true, status: 503, message: client.BUSY_MESSAGE, retryAfter: '30' });
    expect(client.BUSY_MESSAGE).toMatch(/try again/i);
  });

  it('reports a request the compiler refuses (400, 413, 501) as a failed compile with its reason', async () => {
    for (const status of [ 400, 413, 501 ]) {
      stub.reply = () => ({ status, body: { success: false, message: `refused ${status}` } });
      expect(await client.compile({})).toEqual({ success: false, message: 'Compilation failed.', stdout: '', stderr: `refused ${status}\n`, outputs: {}, compiler: null });
    }
  });

  it('answers 502 for an unreachable compiler or an answer it cannot read, without the internal reason', async () => {
    await expect(client.compile({}, { url: 'http://127.0.0.1:9' })).rejects.toEqual({ public: true, status: 502, message: client.UNAVAILABLE_MESSAGE });
    stub.reply = () => ({ status: 500, body: 'oops' });
    await expect(client.compile({})).rejects.toMatchObject({ status: 502 });
    stub.reply = () => ({ status: 200, body: 'not json' });
    await expect(client.compile({})).rejects.toMatchObject({ status: 502 });
  });

  it('gives up after its own time-out with 504', async () => {
    stub.reply = () => ({ ...ok(), delayMs: 1000 });
    const started = Date.now();
    await expect(client.compile({}, { timeoutMs: 150 })).rejects.toEqual({ public: true, status: 504, message: client.TIMEOUT_MESSAGE });
    expect(Date.now() - started).toBeLessThan(900);
  });

  it('GET /health', async () => {
    stub.reply = () => ({ status: 200, body: { ok: true, running: 0, maxConcurrent: 2, timeoutS: 180 } });
    expect(await client.health()).toEqual({ ok: true, running: 0, maxConcurrent: 2, timeoutS: 180 });
    expect(stub.requests[0]).toMatchObject({ method: 'GET', url: '/health' });
  });
});

describe('the time-outs', () => {
  const config = () => require('../lib/config');
  const loadConfig = env => spawnSync(process.execPath, [ '-e', 'require("./lib/config")' ], {
    cwd: apiDir,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });

  it('wait strictly longer in the client than the compiler (180 s and 210 s by default)', () => {
    const { compiler } = config();
    expect(compiler.timeoutSeconds).toBe(180);
    expect(compiler.clientTimeoutSeconds).toBe(210);
    expect(compiler.clientTimeoutSeconds).toBeGreaterThan(compiler.timeoutSeconds);
    expect(loadConfig({ COMPILE_TIMEOUT: '300', COMPILER_CLIENT_TIMEOUT: '' }).status).toBe(0);
  });

  it('refuse to start with a client time-out that is not longer', () => {
    for (const client of [ '180', '100' ]) {
      const run = loadConfig({ COMPILE_TIMEOUT: '180', COMPILER_CLIENT_TIMEOUT: client });
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain('must be longer than COMPILE_TIMEOUT');
    }
  });

  it('need none of the PHP builder settings any more', () => {
    const run = loadConfig({ PATCH_BUILDER_PATH: '', HEAVY_BUILD_SCRIPT_PATH: '', BUILD_SOURCE_PATH: '', BUILD_TEMP_PATH: '', JS_BUILD_TYPE: '' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(config()).not.toHaveProperty('patchBuilder');
  });
});

describe('PUT /builds/:id', () => {
  it('sends the stored sources to the compiler and answers the shape the SPA reads', async () => {
    const id = await addPatch({ parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' } ] });
    const { status, body } = await compile(id);
    expect(status).toBe(200);
    expect(body).toEqual({ message: 'Compilation succeeded.', stdout: 'Building patch Gain\n', stderr: 'a warning\n', success: true, status: 200 });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0].body).toEqual({
      name: 'Gain',
      compilationType: 'cpp',
      inputs: 2,
      outputs: 2,
      parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' } ],
      files: [ { name: 'GainPatch.hpp', content: b64('class GainPatch {};') }, { name: 'GainCurve.h', content: b64('// curve') } ],
      targets: [ 'sysex', 'web' ],
      platform: 'OWL2',
    });
  });

  it('stores the outputs where GET /builds/:id and the build flags read them', async () => {
    const id = await addPatch();
    await compile(id);
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'))).toEqual(SYX);
    expect(fs.readFileSync(path.join(api.dirs.js, 'Gain.min.js'), 'utf8')).toBe('var a=1;\n');
    const info = (await api.request('GET', `/patch/${id}`)).body.result;
    expect(info).toMatchObject({ sysExAvailable: true, jsAvailable: true, cAvailable: false });
    const download = await api.request('GET', `/builds/${id}?format=sysex`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toBe('attachment; filename=Gain.syx');
    expect(download.headers.get('content-length')).toBe(String(SYX.length));
    const js = await api.request('GET', `/builds/${id}?format=js&download=0`);
    expect(js.body).toBe('var a=1;\n');
    expect(fs.readdirSync(api.dirs.sysex)).toEqual([ 'Gain.syx' ]); // no temporary files left
  });

  it('builds only the web target for format=js, and both for sysex and c', async () => {
    const id = await addPatch();
    stub.reply = () => ok({ web: { name: 'patch.min.js', size: 1, content: b64('1') } });
    expect((await compile(id, { body: { format: 'js' } })).body.success).toBe(true);
    stub.reply = () => ok();
    await compile(id, { body: { format: 'sysex' } });
    await compile(id, { body: { format: 'c' } });
    expect(stub.requests.map(r => r.body.targets)).toEqual([ [ 'web' ], [ 'sysex', 'web' ], [ 'sysex', 'web' ] ]);
  });

  it('keeps a compile error as HTTP 200 success:false, and the previous builds', async () => {
    const id = await addPatch();
    await compile(id);
    stub.reply = () => ({ status: 200, body: { success: false, message: 'Compilation failed.', status: 200, stdout: 'make sysex', stderr: 'GainPatch.hpp:1:1: error: nope\n', outputs: {} } });
    const { status, body } = await compile(id);
    expect(status).toBe(200);
    expect(body).toEqual({ message: 'Compilation failed.', stdout: 'make sysex', stderr: 'GainPatch.hpp:1:1: error: nope\n', success: false, status: 200 });
    expect(fs.readFileSync(path.join(api.dirs.sysex, 'Gain.syx'))).toEqual(SYX);
  });

  it('answers 503 with a "try again" message and Retry-After when the compiler is busy', async () => {
    const id = await addPatch();
    stub.reply = () => ({ status: 503, headers: { 'Retry-After': '10' }, body: { success: false, message: 'busy' } });
    const { status, headers, body } = await compile(id);
    expect(status).toBe(503);
    expect(headers.get('retry-after')).toBe('10');
    // The SPA throws on status >= 400 and shows `message` in its Error dialog.
    expect(body).toEqual({ success: false, status: 503, message: 'The compiler is busy. Please try again in a minute.', retryAfter: '10' });
  });

  it('answers 502 when the compiler cannot be reached', async () => {
    const id = await addPatch();
    stub.reply = () => ({ status: 502, body: '<html>bad gateway</html>' });
    const { status, body } = await compile(id);
    expect(status).toBe(502);
    expect(body).toEqual({ success: false, status: 502, message: 'The compiler is not available. Please try again later.' });
  });

  it('reports a source file it cannot read as a failed compile, without calling the compiler', async () => {
    const id = await addPatch();
    fs.rmSync(path.join(api.uploadsDir, id, 'GainCurve.h'));
    const { status, body } = await compile(id);
    expect(status).toBe(200);
    expect(body).toEqual({ message: 'Compilation failed.', stdout: '', stderr: `Download of /api/patch/${id}/files/GainCurve.h failed.\n`, success: false, status: 200 });
    expect(stub.requests).toHaveLength(0);
  });

  it('reports a patch without sources as a failed compile', async () => {
    const id = await addPatch({ github: [] }, {});
    const { body } = await compile(id);
    expect(body).toMatchObject({ success: false, stderr: 'No source code available for this patch.\n' });
    expect(stub.requests).toHaveLength(0);
  });

  it('never reads outside UPLOAD_PATH/<dir>/', async () => {
    fs.writeFileSync(path.join(api.uploadsDir, 'secret.h'), 'secret');
    const id = await addPatch({ github: [ '/api/patch/../files/secret.h', '/api/patch/%2e%2e/files/secret.h', 'https://www.rebeltech.org/wp-content/uploads/patch-files/x/..%2Fsecret.h' ] }, {});
    const { body } = await compile(id);
    expect(body.success).toBe(false);
    expect(body.stderr).toMatch(/^Download of .* failed\.\n$/);
    expect(stub.requests).toHaveLength(0);
  });

  it('never builds a patch with a nested file: a pd or heavy patch with lib/voice.pd fails before the compiler', async () => {
    for (const compilationType of [ 'pd', 'heavy' ]) {
      const id = await addPatch({ compilationType }, {});
      fs.mkdirSync(path.join(api.uploadsDir, id, 'lib'), { recursive: true });
      fs.writeFileSync(path.join(api.uploadsDir, id, 'Main.pd'), '#N canvas 0 0 450 300 12;\n');
      fs.writeFileSync(path.join(api.uploadsDir, id, 'lib', 'voice.pd'), '#N canvas 0 0 450 300 12;\n');
      await api.collection.update({ _id: id }, { $set: { github: [ `/api/patch/${id}/files/Main.pd`, `/api/patch/${id}/files/lib/voice.pd` ] } });
      const { body } = await compile(id);
      expect(body, compilationType).toMatchObject({ success: false, stderr: `Download of /api/patch/${id}/files/lib/voice.pd failed.\n` });
    }
    // Nor with an encoded `/`, nor a nested main file.
    const id = await addPatch({ compilationType: 'pd' }, {});
    fs.mkdirSync(path.join(api.uploadsDir, id, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(api.uploadsDir, id, 'lib', 'voice.pd'), '#N canvas 0 0 450 300 12;\n');
    for (const entry of [ `/api/patch/${id}/files/lib%2Fvoice.pd`, `/api/patch/${id}/files/lib/voice.pd`, `https://www.rebeltech.org/wp-content/uploads/patch-files/${id}/lib%2Fvoice.pd` ]) {
      await api.collection.update({ _id: id }, { $set: { github: [ entry ] } });
      const { body } = await compile(id);
      expect(body.success, entry).toBe(false);
      expect(body.stderr, entry).toMatch(/^Download of .* failed\.\n$/);
    }
    expect(stub.requests).toHaveLength(0);
  });

  it('never reads a source through a symlink', async () => {
    const outside = fs.mkdtempSync(path.join(path.dirname(api.uploadsDir), 'outside-'));
    fs.writeFileSync(path.join(outside, 'secret.h'), 'secret');
    const id = await addPatch({}, { 'GainPatch.hpp': 'class GainPatch {};' });
    fs.symlinkSync(path.join(outside, 'secret.h'), path.join(api.uploadsDir, id, 'Secret.h'));
    await api.collection.update({ _id: id }, { $set: { github: [ `/api/patch/${id}/files/GainPatch.hpp`, `/api/patch/${id}/files/Secret.h` ] } });
    const { body } = await compile(id);
    expect(body).toMatchObject({ success: false, stderr: `Download of /api/patch/${id}/files/Secret.h failed.\n` });
    expect(stub.requests).toHaveLength(0);
  });

  it('reads the WordPress form of a stored URL from UPLOAD_PATH/<dir>/<name>', async () => {
    fs.mkdirSync(path.join(api.uploadsDir, 'tmp55f9a1bd53df71.81542285'), { recursive: true });
    fs.writeFileSync(path.join(api.uploadsDir, 'tmp55f9a1bd53df71.81542285', 'Chorus2Patch.hpp'), 'class Chorus2Patch {};');
    const id = await addPatch({ github: [ 'https://www.rebeltech.org/wp-content/uploads/patch-files/tmp55f9a1bd53df71.81542285/Chorus2Patch.hpp' ] }, {});
    expect((await compile(id)).body.success).toBe(true);
    expect(stub.requests[0].body.files).toEqual([ { name: 'Chorus2Patch.hpp', content: b64('class Chorus2Patch {};') } ]);
  });

  it('reads GitHub sources through the contents API', async () => {
    github.reply = () => ({ status: 200, body: { content: b64('class PhaserPatch {};') } });
    const id = await addPatch({ github: [ 'https://github.com/pingdynasty/OwlPatches/blob/master/Phaser/PhaserPatch.hpp' ] }, {});
    expect((await compile(id)).body.success).toBe(true);
    expect(github.requests[0]).toMatchObject({ method: 'GET', url: '/repos/pingdynasty/OwlPatches/contents/Phaser/PhaserPatch.hpp?ref=master' });
    expect(stub.requests[0].body.files).toEqual([ { name: 'PhaserPatch.hpp', content: b64('class PhaserPatch {};') } ]);
    github.reply = () => ({ status: 404, body: { message: 'Not Found' } });
    expect((await compile(id)).body).toMatchObject({ success: false, stderr: 'Download of https://github.com/pingdynasty/OwlPatches/blob/master/Phaser/PhaserPatch.hpp failed.\n' });
  });

  // Review F6 (cycle 32 nested-names review): the blob's path is split, checked and encoded before it reaches GitHub.
  it('never sends a GitHub blob path with dot or empty segments, or an unsafe file name, to the contents API', async () => {
    github.reply = () => ({ status: 200, body: { content: b64('class X {};') } });
    const refused = [
      'https://github.com/o/r/blob/main/a/../../x.pd',
      'https://github.com/o/r/blob/main/a/%2e%2e/%2E%2E/x.pd',
      'https://github.com/o/r/blob/main/./x.pd',
      'https://github.com/o/r/blob/main/a//x.pd',
      'https://github.com/o/r/blob/main/a%2F..%2F..%2Fx.pd',
      'https://github.com/o/r/blob/main/lib/-rf.pd',
      'https://github.com/o/r/blob/main/lib/.hidden.h',
      'https://github.com/o/r/blob/main/lib/a%20b.h',
      'https://github.com/o/r/blob/main/lib/%zz.h',
      'https://github.com/../r/blob/main/x.pd',
      'https://github.com/o/%2e%2e/blob/main/x.pd',
    ];
    for (const entry of refused) {
      const id = await addPatch({ github: [ entry ] }, {});
      const { body } = await compile(id);
      expect(body, entry).toMatchObject({ success: false, stderr: `Download of ${entry} failed.\n` });
    }
    expect(github.requests.map(r => r.url)).toEqual([]);
    expect(stub.requests).toHaveLength(0);
  });

  it('encodes each segment of a GitHub blob path', async () => {
    github.reply = () => ({ status: 200, body: { content: b64('class X {};') } });
    const id = await addPatch({ github: [ 'https://github.com/o/r/blob/main/my%20dir/sub;x/X.hpp?raw=true' ] }, {});
    expect((await compile(id)).body.success).toBe(true);
    expect(github.requests.map(r => r.url)).toEqual([ '/repos/o/r/contents/my%20dir/sub%3Bx/X.hpp?ref=main' ]);
    expect(stub.requests[0].body.files).toEqual([ { name: 'X.hpp', content: b64('class X {};') } ]);
  });

  it('picks the compilation type from the stored type, else from the main file', async () => {
    const cases = [
      [ { compilationType: 'cpp' }, { 'Fx.dsp': 'process = _;' }, 'faust' ],
      [ { compilationType: 'faust' }, { 'FaustPatch.hpp': '', 'Fx.dsp': '' }, 'faust' ],
      [ { compilationType: 'cpp' }, { 'Drone.pd': '#N canvas;' }, 'pd' ],
      [ { compilationType: 'cpp' }, { 'Sine.soulpatch': '{}' }, 'soul' ],
      [ { compilationType: 'gen' }, { 'Gen.cpp': '' }, 'gen' ],
      [ { compilationType: 'maximilian' }, { 'Maxi.cpp': '' }, 'maximilian' ],
      [ {}, { 'GainPatch.hpp': '' }, 'cpp' ],
    ];
    for (const [ overrides, files, type ] of cases) {
      stub.requests.length = 0;
      const id = await addPatch(overrides, files);
      await compile(id);
      expect(stub.requests[0].body.compilationType).toBe(type);
    }
  });

  it('stores a Heavy C export (a .zip output) under C_PATH/<id>/ and leaves the targets to the compiler', async () => {
    const id = await addPatch({ compilationType: 'heavy' }, { 'Drone.pd': '#N canvas;' });
    stub.reply = () => ok({ c: { name: 'patch.zip', size: 3, content: b64('ZIP') } });
    const { body } = await compile(id);
    expect(body.success).toBe(true);
    expect(stub.requests[0].body).toMatchObject({ compilationType: 'heavy' });
    expect(stub.requests[0].body).not.toHaveProperty('targets');
    expect(fs.readFileSync(path.join(api.dirs.c, id, 'Gain.zip'), 'utf8')).toBe('ZIP');
    expect((await api.request('GET', `/patch/${id}`)).body.result.cAvailable).toBe(true);
  });

  it('fails a compile whose wanted outputs are missing', async () => {
    const id = await addPatch();
    stub.reply = () => ok({ web: { name: 'patch.min.js', size: 1, content: b64('1') } });
    const { body } = await compile(id);
    expect(body).toMatchObject({ success: false, stderr: 'a warning\nThe compiler returned no sysex build.\n' });
    const heavy = await addPatch({ compilationType: 'heavy' }, { 'Drone.pd': '' });
    stub.reply = () => ok({});
    expect((await compile(heavy)).body).toMatchObject({ success: false, stderr: 'a warning\nThe compiler returned no c build.\n' });
  });

  it('answers 501 for a pdlang patch, which has no device build yet, without calling the compiler', async () => {
    for (const type of [ 'pdlang', 'PDLang' ]) {
      const id = await addPatch({ compilationType: type }, { 'Main.pd': '#N canvas 0 0 450 300 12;' });
      const { status, body } = await compile(id);
      expect(status).toBe(501);
      expect(body).toEqual({ success: false, status: 501, message: 'A pdlang patch has no device build yet.' });
      const js = await compile(id, { body: { format: 'js' } });
      expect(js.status).toBe(501);
    }
    expect(stub.requests).toHaveLength(0);
    // Other users still get the 401 first.
    const id = await addPatch({ compilationType: 'pdlang' }, { 'Main.pd': '' });
    expect((await compile(id, { cookie: bob })).status).toBe(401);
  });

  it('knows a stored pdlang type, also over a .pd main file', async () => {
    const build = require('../lib/patch-build');
    expect(build.compilationTypeOf({ compilationType: 'pdlang' }, 'Main.pd')).toBe('pdlang');
    expect(build.compilationTypeOf({ compilationType: 'cpp' }, 'Main.pd')).toBe('pd');
    expect(build.hasDeviceBuild('pdlang')).toBe(false);
    expect(build.hasDeviceBuild('pd')).toBe(true);
  });

  it('still checks the user before compiling anything', async () => {
    const id = await addPatch();
    expect((await compile(id, { cookie: bob })).status).toBe(401);
    expect((await api.request('PUT', `/builds/${id}`)).status).toBe(401);
    expect(stub.requests).toHaveLength(0);
  });
});
