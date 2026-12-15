// Build queue: on-demand OWL3 builds (202 and dedupe, anonymous refused, busy compiler retried), platform
// selection with the compiler named, and the background queue (window, cap, popularity order, idle check,
// priority over interactive builds). Compiler stubs are HTTP servers on 127.0.0.1; the background queue runs
// against a fake build function.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const IMAGE3 = 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl3@sha256:31bd85531fe4b3d7e5a4dc7fd91514ad4842c9fb249dab3b8d9ca132820f7aa5';
const COMMIT = 'a17e2531b3f507dafebb632c3760f0ee5ed0f21d';
const syx = text => Buffer.from([ 0xf0, 0x7d, 0x00, 0x10, ...Buffer.from(text), 0xf7 ]);

let stub;
let api;
let alice;

const startStub = async () => {
  const s = { requests: 0, gate: null, replies: [] };
  s.server = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', async () => {
      s.requests++;
      if (s.gate) {
        await s.gate;
      }
      const reply = s.replies.length ? s.replies.shift() : 'ok';
      if (reply === 'busy') {
        res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '1' });
        return res.end(JSON.stringify({ message: 'busy' }));
      }
      const body = reply === 'fail'
        ? { success: false, stdout: '', stderr: 'error: nope\n', outputs: {}, compiler: { platform: 'OWL3', image: IMAGE3, commit: COMMIT } }
        : { success: true, stdout: 'ok', stderr: '', compiler: { platform: 'OWL3', image: IMAGE3, commit: COMMIT },
          outputs: { sysex: { name: 'p.syx', content: syx('three').toString('base64') } } };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(body));
    });
  });
  await new Promise(resolve => s.server.listen(0, '127.0.0.1', resolve));
  s.url = `http://127.0.0.1:${s.server.address().port}`;
  return s;
};

beforeAll(async () => {
  stub = await startStub();
  api = await startApi({ env: { COMPILER_URL_OWL3: stub.url, ON_DEMAND_BUILDS: '1', BUILD_QUEUE_RETRY_SECONDS: '0', BUILD_QUEUE_FAILURE_COOLDOWN: '600' } });
  alice = api.addUser('alice', { id: 7 });
});
afterAll(async () => {
  await api.close();
  stub.server.closeAllConnections();
  await new Promise(resolve => stub.server.close(resolve));
});
beforeEach(async () => {
  stub.requests = 0;
  stub.gate = null;
  stub.replies = [];
  await api.collection.remove({});
  await api.db.get('builds').remove({});
  await api.db.get('buildqueue').remove({});
  fs.readdirSync(api.dirs.sysex).forEach(f => fs.rmSync(path.join(api.dirs.sysex, f)));
});

const addPatch = async (name = 'Gain', extra = {}) => {
  const doc = await api.collection.insert(patchFixture({ name, seoName: name, author: { wordpressId: 7 }, ...extra }));
  const id = String(doc._id);
  fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
  fs.writeFileSync(path.join(api.uploadsDir, id, `${name}Patch.hpp`), 'class P {};');
  await api.collection.update({ _id: doc._id }, { $set: { github: [ `/api/patch/${id}/files/${name}Patch.hpp` ] } });
  return id;
};
const wait = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) {
      return value;
    }
    if (Date.now() > end) {
      throw new Error('timed out');
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const status = async id => (await api.request('GET', `/builds/${id}/status?platform=OWL3`)).body;
const ask = (id, cookie = alice) => api.request('GET', `/builds/${id}?platform=OWL3`, { cookie });

describe('on-demand OWL3 builds', () => {
  it('are off without ON_DEMAND_BUILDS: a signed-in request gets the normal 404 and nothing compiles', async () => {
    const config = require('../lib/config');
    const id = await addPatch();
    config.buildQueue.interactive.onDemand = false;
    try {
      const res = await ask(id);
      expect(res.status).toBe(404);
      expect(res.body.message).toMatch(/not available .*OWL3/);
    } finally {
      config.buildQueue.interactive.onDemand = true;
    }
    expect(stub.requests).toBe(0);
  });

  it('a signed-in request queues the compile, answers 202, and joins concurrent requests into one compile', async () => {
    const id = await addPatch();
    let open;
    stub.gate = new Promise(resolve => { open = resolve; });
    const first = await ask(id);
    expect(first.status).toBe(202);
    expect(first.body.build).toMatchObject({ platform: 'OWL3' });
    const second = await ask(id);
    const third = await ask(id);
    expect([ second.status, third.status ]).toEqual([ 202, 202 ]);
    expect((await status(id)).state).toBe('compiling');
    open();
    await wait(async () => (await status(id)).state === 'ready');
    expect(stub.requests).toBe(1);
    const done = await ask(id);
    expect(done.status).toBe(200);
    expect(done.headers.get('x-build-platform')).toBe('OWL3');
    expect(done.headers.get('x-build-compiler')).toBe('OwlProgram v24.1');
    expect(done.headers.get('x-build-compiler-image')).toBe(IMAGE3);
  });

  it('refuses anonymous users: the usual 404, nothing queued', async () => {
    const id = await addPatch();
    const res = await api.request('GET', `/builds/${id}?platform=OWL3`);
    expect(res.status).toBe(404);
    expect(res.body.message).toMatch(/not available/);
    expect(stub.requests).toBe(0);
    expect((await status(id)).state).toBe('none');
  });

  it('retries later when the compiler is busy instead of failing', async () => {
    const id = await addPatch();
    stub.replies = [ 'busy', 'busy' ];
    expect((await ask(id)).status).toBe(202);
    await wait(async () => (await status(id)).state === 'ready');
    expect(stub.requests).toBe(3);
  });

  it('a failed compile is 404 with the failure for a while, and does not replace the last good build', async () => {
    const id = await addPatch();
    stub.replies = [ 'fail' ];
    expect((await ask(id)).status).toBe(202);
    await wait(async () => (await status(id)).state === 'failed');
    const again = await ask(id);
    expect(again.status).toBe(404);
    expect(again.body.build.state).toBe('failed');
    expect(stub.requests).toBe(1);
    expect(fs.existsSync(path.join(api.dirs.sysex, 'Gain.owl3.syx'))).toBe(false);
  });
});

describe('platform selection', () => {
  it('serves OWL2 by default and OWL3 on request, naming the compiler', async () => {
    const id = await addPatch();
    fs.writeFileSync(path.join(api.dirs.sysex, 'Gain.syx'), syx('two'));
    fs.writeFileSync(path.join(api.dirs.sysex, 'Gain.owl3.syx'), syx('three'));
    await api.db.get('builds').insert({ patchId: id, platform: 'OWL3', build: { compiledAt: new Date(), compilerImage: IMAGE3, compilerCommit: COMMIT } });
    const two = await api.request('GET', `/builds/${id}`);
    expect(two.headers.get('x-build-platform')).toBe('OWL2');
    expect(two.headers.get('x-build-compiler')).toBe('OwlProgram e7f70b5');
    const three = await api.request('GET', `/builds/${id}?platform=owl3`);
    expect(three.status).toBe(200);
    expect(three.headers.get('x-build-platform')).toBe('OWL3');
    expect(three.headers.get('x-build-compiler')).toBe('OwlProgram v24.1');
    expect((await api.request('GET', `/builds/${id}?platform=OWL9`)).status).toBe(400);
  });
});

describe('background queue', () => {
  let createBackground;
  let popularity;
  let inWindow;
  beforeAll(() => ({ createBackground, popularity, inWindow } = require('../lib/background-builds')));
  const window = { start: 2 * 60, end: 6 * 60 };
  const at = hhmm => () => new Date(`2030-01-02T${hhmm}:00Z`);
  const setup = async (over = {}) => {
    const built = [];
    const bg = createBackground({
      db: api.db,
      build: async patch => { built.push(patch.seoName); return { success: true }; },
      queue: { busy: () => false },
      idleMs: () => Infinity,
      settings: () => ({ enabled: true, window, perNight: 2, idleMinutes: 10, tickSeconds: 60, retryDays: 30 }),
      now: at('03:00'),
      hasBuild: patch => built.includes(patch.seoName), // a build leaves its file
      ...over,
    });
    return { bg, built };
  };
  const populate = async () => {
    await addPatch('Quiet', { downloadCount: 1 });
    await addPatch('Loved', { downloadCount: 10, starList: [ { userId: 1 }, { userId: 2 } ] }); // 20
    await addPatch('Common', { downloadCount: 12 });
    await addPatch('Hidden', { downloadCount: 999, published: false });
  };

  it('is off by default', () => {
    expect(require('../lib/config').buildQueue.background.enabled).toBe(false);
  });

  it('builds the most popular first (downloads + 5 per star), published patches only', async () => {
    await populate();
    const { bg, built } = await setup({ settings: () => ({ enabled: true, window, perNight: 10, idleMinutes: 10, tickSeconds: 60, retryDays: 30 }) });
    expect((await bg.tick()).reason).toBe('nothing-to-build');
    expect(popularity({ downloadCount: 3, starList: [ 1, 2 ] })).toBe(13);
    expect(built.slice(0, 3)).toEqual([ 'Loved', 'Common', 'Quiet' ]);
    expect(built).not.toContain('Hidden');
  });

  it('stops at the cap per night, and the count survives a new instance', async () => {
    await populate();
    const first = await setup();
    expect(await first.bg.tick()).toMatchObject({ reason: 'cap-reached', started: 2 });
    const second = await setup();
    expect(await second.bg.tick()).toMatchObject({ reason: 'cap-reached', started: 0 });
    const nextNight = await setup({ now: () => new Date('2030-01-03T03:00:00Z') });
    expect((await nextNight.bg.tick()).started).toBe(2);
  });

  it('only runs inside the window, which may pass midnight', async () => {
    await populate();
    const { bg, built } = await setup({ now: at('12:00') });
    expect((await bg.tick()).reason).toBe('outside-window');
    expect(built).toEqual([]);
    expect(inWindow(new Date('2030-01-02T23:30:00Z'), { start: 22 * 60, end: 4 * 60 })).toBe(true);
    expect(inWindow(new Date('2030-01-02T05:00:00Z'), { start: 22 * 60, end: 4 * 60 })).toBe(false);
  });

  it('waits while users are active (a request within the idle minutes)', async () => {
    await populate();
    const { bg, built } = await setup({ idleMs: () => 5 * 60 * 1000 });
    expect((await bg.tick()).reason).toBe('users-active');
    expect(built).toEqual([]);
    const quiet = await setup({ idleMs: () => 11 * 60 * 1000 });
    expect((await quiet.bg.tick()).started).toBe(2);
  });

  it('yields to an interactive build, also when one arrives between two compiles', async () => {
    await populate();
    expect((await (await setup({ queue: { busy: () => true } })).bg.tick()).reason).toBe('interactive-busy');
    let calls = 0;
    const { bg, built } = await setup({ queue: { busy: () => calls++ > 0 } });
    expect(await bg.tick()).toMatchObject({ reason: 'interactive-busy', started: 1 });
    expect(built).toHaveLength(1);
  });

  it('never rebuilds an existing OWL3 build, and leaves recently failed patches alone', async () => {
    await populate();
    const loved = await api.collection.findOne({ seoName: 'Loved' });
    await api.db.get('builds').insert({ patchId: String(loved._id), platform: 'OWL3', failures: [ { failedAt: new Date('2030-01-01T00:00:00Z'), log: 'x' } ] });
    const built = [];
    const { bg } = await setup({ build: async patch => { built.push(patch.seoName); return { success: true }; }, hasBuild: patch => patch.seoName === 'Common' || built.includes(patch.seoName), settings: () => ({ enabled: true, window, perNight: 10, idleMinutes: 10, tickSeconds: 60, retryDays: 30 }) });
    await bg.tick();
    expect(built).toEqual([ 'Quiet' ]);
  });

  it('a busy compiler stops the run without counting it', async () => {
    await populate();
    const { bg } = await setup({ build: async () => { throw { status: 503, public: true }; } });
    expect(await bg.tick()).toMatchObject({ reason: 'compiler-busy', started: 0 });
    const doc = await api.db.get('buildqueue').findOne({ kind: 'background' });
    expect(doc.started).toBe(0);
  });

  it('does nothing when off', async () => {
    await populate();
    const { bg, built } = await setup({ settings: () => ({ enabled: false, window, perNight: 5, idleMinutes: 0, tickSeconds: 60, retryDays: 1 }) });
    expect((await bg.tick()).reason).toBe('disabled');
    expect(built).toEqual([]);
  });
});
