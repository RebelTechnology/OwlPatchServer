// Device runs, counters and stats (DEL11): POST /runs, GET /runs/:patchId, GET /stats, GET /stats/regressions.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const IMAGE_A = 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl2@sha256:7d6eb683ac27b7ced76355357763a9bdb8697c0b9a7fbd5a970db756ff7eeb0f';
const IMAGE_B = 'ghcr.io/rebeltechnology/owlprogram:v24.2-owl2@sha256:31bd85531fe4b3d7e5a4dc7fd91514ad4842c9fb249dab3b8d9ca132820f7aa5';
const COMMIT_A = 'a17e2531b3f507dafebb632c3760f0ee5ed0f21d';
const COMMIT_B = 'b27e2531b3f507dafebb632c3760f0ee5ed0f21d';

let api;
let alice;
let bob;
let admin;
let id;

const setBuild = (image, commit, compiledAt) => api.db.get('builds').remove({}).then(() =>
  api.db.get('builds').insert({ patchId: id, platform: 'OWL2', build: { compiledAt, compilerImage: image, compilerCommit: commit } }));
const report = (body, cookie = alice) => api.request('POST', '/runs', { cookie, body: { patchId: id, platform: 'OWL2', device: 'OWL-MIDI-1', result: 'works', ...body } });
const settle = () => new Promise(resolve => setTimeout(resolve, 30)); // counters are written after the response

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 9, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  await api.collection.remove({});
  for (const name of [ 'runs', 'builds', 'counters' ]) {
    await api.db.get(name).remove({});
  }
  fs.readdirSync(api.dirs.sysex).forEach(f => fs.rmSync(path.join(api.dirs.sysex, f)));
  const doc = await api.collection.insert(patchFixture({ name: 'Gain', seoName: 'Gain', author: { wordpressId: 7 } }));
  id = String(doc._id);
  fs.writeFileSync(path.join(api.dirs.sysex, 'Gain.syx'), 'SYSEX');
  await setBuild(IMAGE_A, COMMIT_A, new Date('2026-01-01T00:00:00Z'));
});

describe('POST /runs', () => {
  it('is for signed-in users', async () => {
    expect((await report({}, null)).status).toBe(401);
  });

  it('stores a run, filling in the compiler fields and the time from the build record', async () => {
    const { status, body } = await report({ firmware: 'v22', cpu: 38, mem: 12345, note: ' nice ', compilerImage: 'forged', at: '2000-01-01' });
    expect(status).toBe(201);
    expect(body.result).toMatchObject({
      platform: 'OWL2', device: 'OWL-MIDI-1', firmware: 'v22', cpu: 38, mem: 12345, result: 'works', note: 'nice',
      compilerImage: IMAGE_A, compilerCommit: COMMIT_A, compiler: 'OwlProgram v24.1',
    });
    expect(new Date(body.result.at).getTime()).toBeGreaterThan(Date.now() - 60000);
    const stored = await api.db.get('runs').find({});
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ patchId: id, compilerImage: IMAGE_A, compilerCommit: COMMIT_A });
    expect(new Date(stored[0].buildCompiledAt).toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(body.result).not.toHaveProperty('userId');
  });

  it('keeps every run', async () => {
    await report({ cpu: 30 });
    await report({ cpu: 31 });
    await report({ result: 'fails' });
    expect(await api.db.get('runs').find({})).toHaveLength(3);
  });

  it('reads a patch built before platforms as an OWL2 build with the old compiler', async () => {
    await api.db.get('builds').remove({});
    const { status, body } = await report({});
    expect(status).toBe(201);
    expect(body.result.compilerCommit).toBe('e7f70b5083b2c39b8bb5c32046d2cce0623050e9');
  });

  it('rejects what is not valid', async () => {
    expect((await report({ result: 'maybe' })).status).toBe(400);
    expect((await report({ device: '' })).status).toBe(400);
    expect((await report({ cpu: 'high' })).status).toBe(400);
    expect((await report({ cpu: 101 })).status).toBe(400);
    expect((await report({ mem: -1 })).status).toBe(400);
    expect((await report({ note: 'x'.repeat(501) })).status).toBe(400);
    expect((await report({ platform: 'OWL9' })).status).toBe(400);
    expect((await report({ patchId: 'nope' })).status).toBe(400);
    expect((await report({ patchId: '0'.repeat(24) })).status).toBe(404);
    expect((await report({ platform: 'OWL3' })).status).toBe(400); // no OWL3 build
    expect(await api.db.get('runs').find({})).toHaveLength(0);
  });
});

describe('GET /runs/:patchId', () => {
  it('is public and shows the latest run per device and compiler, without who sent it', async () => {
    await report({ cpu: 30 });
    await report({ cpu: 40 });
    await report({ device: 'OWL-MIDI-2', result: 'fails', note: 'crackles' }, bob);
    const { status, body } = await api.request('GET', `/runs/${id}`);
    expect(status).toBe(200);
    const runs = body.result.runs;
    expect(runs).toHaveLength(2);
    expect(runs.find(r => r.device === 'OWL-MIDI-1').cpu).toBe(40);
    expect(runs.find(r => r.device === 'OWL-MIDI-2')).toMatchObject({ result: 'fails', note: 'crackles' });
    expect(JSON.stringify(body)).not.toContain('userId');
    expect(body.result.changes).toEqual([]);
  });

  it('notes a rise in CPU after a compiler change, and not a fall', async () => {
    await report({ cpu: 38, mem: 10000 });
    await setBuild(IMAGE_B, COMMIT_B, new Date('2026-02-01T00:00:00Z'));
    await report({ cpu: 52, mem: 10000 });
    const { body } = await api.request('GET', `/runs/${id}`);
    expect(body.result.runs).toHaveLength(2);
    expect(body.result.changes).toHaveLength(1);
    expect(body.result.changes[0]).toMatchObject({ device: 'OWL-MIDI-1', cpuDelta: 14, memDelta: null, rose: true });
    expect(body.result.changes[0].from.compiler).toBe('OwlProgram v24.1');
    expect(body.result.changes[0].to.compiler).toBe('OwlProgram v24.2');

    await report({ cpu: 20 }); // a later run on the new compiler lowers it
    const after = await api.request('GET', `/runs/${id}`);
    expect(after.body.result.changes).toEqual([]);
  });

  it('answers 400 for a malformed id', async () => {
    expect((await api.request('GET', '/runs/nope')).status).toBe(400);
  });
});

describe('counters and GET /stats', () => {
  it('counts a build served and a patch created or edited, by day and patch; admin only', async () => {
    expect((await api.request('GET', '/stats')).status).toBe(401);
    expect((await api.request('GET', '/stats', { cookie: alice })).status).toBe(403);

    expect((await api.request('GET', `/builds/${id}`)).status).toBe(200);
    expect((await api.request('GET', `/builds/${id}?download=0`)).status).toBe(200);
    expect((await api.request('GET', `/builds/${id}?platform=OWL3`)).status).toBe(404); // not served: not counted
    const created = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Counted', description: 'd', tags: [], compilationType: 'cpp', github: [], parameters: [], inputs: 2, outputs: 2 } } });
    expect(created.status).toBe(200);
    const edited = await api.request('PUT', `/patch/${created.body._id}`, { cookie: alice, body: { patch: { ...created.body.patch, description: 'changed' } } });
    expect(edited.status).toBe(200);
    await settle();

    const { status, body } = await api.request('GET', '/stats', { cookie: admin });
    expect(status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect(body.result.totals).toEqual({ loads: 2, stores: 2 });
    expect(body.result.days).toEqual([ { day: today, loads: 2, stores: 2 } ]);
    expect(body.result.patches.find(p => p.patchId === id)).toMatchObject({ seoName: 'Gain', loads: 2, stores: 0 });
    expect(body.result.patches.find(p => p.patchId === created.body._id)).toMatchObject({ loads: 0, stores: 2 });
  });

  it('takes a range of days', async () => {
    await api.request('GET', `/builds/${id}`);
    await settle();
    const out = await api.request('GET', '/stats?from=2000-01-01&to=2000-01-31', { cookie: admin });
    expect(out.body.result.totals).toEqual({ loads: 0, stores: 0 });
    expect((await api.request('GET', '/stats?from=yesterday', { cookie: admin })).status).toBe(400);
  });
});

describe('GET /stats/regressions', () => {
  it('is admin only', async () => {
    expect((await api.request('GET', '/stats/regressions')).status).toBe(401);
    expect((await api.request('GET', '/stats/regressions', { cookie: alice })).status).toBe(403);
  });

  it('lists CPU or memory changes between two compilers on the same device, beyond the thresholds', async () => {
    await report({ cpu: 38, mem: 10000 });
    await report({ device: 'OWL-MIDI-2', cpu: 38, mem: 10000 });
    await setBuild(IMAGE_B, COMMIT_B, new Date('2026-02-01T00:00:00Z'));
    await report({ cpu: 40, mem: 10500 }); // within the thresholds (5 points, 10%)
    await report({ device: 'OWL-MIDI-2', cpu: 30, mem: 12000 }); // CPU down 8, memory up 20%
    const { status, body } = await api.request('GET', '/stats/regressions', { cookie: admin });
    expect(status).toBe(200);
    expect(body.result).toHaveLength(1);
    expect(body.result[0]).toMatchObject({ patchId: id, seoName: 'Gain', device: 'OWL-MIDI-2', platform: 'OWL2', cpuDelta: -8, memDelta: 2000, rose: true });
  });

  it('ignores runs that failed and runs on one compiler only', async () => {
    await report({ cpu: 10 });
    await setBuild(IMAGE_B, COMMIT_B, new Date('2026-02-01T00:00:00Z'));
    await report({ cpu: 90, result: 'fails' });
    expect((await api.request('GET', '/stats/regressions', { cookie: admin })).body.result).toEqual([]);
  });
});
