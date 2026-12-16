// Saved compositions: GET and POST /compositions, GET and PUT /compositions/:id. Owner only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

let api;
let alice;
let bob;

const PATCH_A = 'a'.repeat(24);
const PATCH_B = 'b'.repeat(24);

const box = (id, inputs, outputs, parameters = []) => ({ id, language: 'cpp', inputs, outputs, inPlace: true, parameters });
const param = name => ({ name, min: 0, max: 1, default: 0.5, unit: '' });

const body = (overrides = {}) => ({
  name: 'My chain',
  descriptor: {
    version: 1,
    frame: { inputs: 2, outputs: 2, blockSize: 64, sampleRate: 48000, controls: [ { id: 'A', name: 'Parameter A' } ] },
    chain: [ box('gain', 2, 2, [ param('Gain') ]), box('delay', 2, 2, [ param('Time') ]) ],
    assignments: [ { control: 'A', targets: [ { box: 'gain', parameter: 'Gain', scale: 1, offset: 0 }, { box: 'delay', parameter: 'Time', scale: 0.5, offset: 0.25 } ] } ],
  },
  boxes: {
    gain: { patchId: PATCH_A, seoName: 'Gain', name: 'Gain' },
    delay: { patchId: PATCH_B, seoName: 'Delay', name: 'Delay' },
  },
  ...overrides,
});

const list = cookie => api.request('GET', '/compositions', { cookie });
const get = (id, cookie = alice) => api.request('GET', '/compositions/' + id, { cookie });
const create = (b, cookie = alice) => api.request('POST', '/compositions', { body: b, cookie });
const put = (id, b, cookie = alice) => api.request('PUT', '/compositions/' + id, { body: b, cookie });

beforeAll(async () => {
  api = await startApi({ env: { COMPOSITION_ENABLED: '1' } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(() => api.close());
beforeEach(() => api.db.get('compositions').remove({}));

describe('/compositions', () => {
  it('is for signed-in users only', async () => {
    expect((await list()).status).toBe(401);
    expect((await api.request('GET', '/compositions/' + '0'.repeat(24))).status).toBe(401);
    expect((await api.request('POST', '/compositions', { body: body() })).status).toBe(401);
    expect((await api.request('PUT', '/compositions/' + '0'.repeat(24), { body: body() })).status).toBe(401);
  });

  it('needs X-Requested-With for writes', async () => {
    expect((await api.request('POST', '/compositions', { body: body(), cookie: alice, csrf: false })).status).toBe(403);
    expect((await api.request('PUT', '/compositions/' + '0'.repeat(24), { body: body(), cookie: alice, csrf: false })).status).toBe(403);
  });

  it('saves a composition and loads it back unchanged', async () => {
    const created = await create(body({ name: '  My chain ' }));
    expect(created.status).toBe(201);
    const saved = created.body.result;
    expect(saved).toMatchObject({ name: 'My chain', boxes: body().boxes, descriptor: body().descriptor });
    expect(saved.id).toMatch(/^[0-9a-f]{24}$/);
    const loaded = await get(saved.id);
    expect(loaded.status).toBe(200);
    expect(loaded.body.result).toEqual(saved);
  });

  it('lists the summaries of the user\'s own compositions, most recently updated first', async () => {
    const one = (await create(body({ name: 'one' }))).body.result;
    await new Promise(r => setTimeout(r, 5));
    const two = (await create(body({ name: 'two' }))).body.result;
    await create(body({ name: 'bob\'s' }), bob);
    await new Promise(r => setTimeout(r, 5));
    await put(one.id, body({ name: 'one again' }));
    const { status, body: listed } = await list(alice);
    expect(status).toBe(200);
    expect(listed.result.map(c => c.name)).toEqual([ 'one again', 'two' ]);
    expect(listed.result[0]).toMatchObject({ id: one.id, boxCount: 2 });
    expect(listed.result[0].descriptor).toBeUndefined();
    expect(listed.result[1].id).toBe(two.id);
  });

  it('updates the name, descriptor and boxes', async () => {
    const saved = (await create(body())).body.result;
    const next = body({ name: 'Shorter' });
    next.descriptor.chain = [ next.descriptor.chain[0] ];
    next.descriptor.assignments = [];
    next.boxes = { gain: next.boxes.gain };
    const updated = await put(saved.id, next);
    expect(updated.status).toBe(200);
    expect(updated.body.result).toMatchObject({ id: saved.id, name: 'Shorter', descriptor: next.descriptor, boxes: next.boxes, createdAt: saved.createdAt });
    expect((await get(saved.id)).body.result.descriptor.chain).toHaveLength(1);
  });

  it('keeps one user\'s compositions from another', async () => {
    const saved = (await create(body())).body.result;
    expect((await get(saved.id, bob)).status).toBe(404);
    expect((await put(saved.id, body({ name: 'taken' }), bob)).status).toBe(404);
    expect((await get(saved.id)).body.result.name).toBe('My chain');
  });

  it('answers 404 for an unknown or malformed id', async () => {
    expect((await get('0'.repeat(24))).status).toBe(404);
    expect((await get('nope')).status).toBe(404);
    expect((await put('0'.repeat(24), body())).status).toBe(404);
    expect((await put('nope', body())).status).toBe(404);
  });

  it('refuses a descriptor that does not validate, with the validator\'s messages', async () => {
    const b = body();
    b.descriptor.assignments[0].targets[0].parameter = 'Nope';
    b.descriptor.chain[1].inputs = 1;
    const { status, body: answer } = await create(b);
    expect(status).toBe(400);
    expect(answer).toMatchObject({ success: false, type: 'not_valid', field: 'descriptor' });
    expect(answer.errors.some(e => e.includes('has no parameter "Nope"'))).toBe(true);
    expect(answer.errors.some(e => e.startsWith('chain[1].inputs'))).toBe(true);
    expect((await list(alice)).body.result).toHaveLength(0);
    const saved = (await create(body())).body.result;
    expect((await put(saved.id, b)).status).toBe(400);
    expect((await get(saved.id)).body.result.descriptor).toEqual(body().descriptor);
  });

  it.each([
    [ 'no name', { name: undefined }, 'name' ],
    [ 'a blank name', { name: '   ' }, 'name' ],
    [ 'a name that is not text', { name: 7 }, 'name' ],
    [ 'a name with a control character', { name: 'a\nb' }, 'name' ],
    [ 'a name over 100 characters', { name: 'x'.repeat(101) }, 'name' ],
    [ 'no descriptor', { descriptor: undefined }, 'descriptor' ],
    [ 'a descriptor that is an array', { descriptor: [] }, 'descriptor' ],
    [ 'no boxes', { boxes: undefined }, 'boxes' ],
    [ 'boxes missing a chain box', { boxes: { gain: { patchId: PATCH_A, seoName: 'Gain', name: 'Gain' } } }, 'boxes' ],
    [ 'boxes with an extra box', { boxes: { ...body().boxes, extra: { patchId: PATCH_A, seoName: 'x', name: 'x' } } }, 'boxes' ],
    [ 'a box with a bad patch ID', { boxes: { ...body().boxes, gain: { patchId: 'xyz', seoName: 'Gain', name: 'Gain' } } }, 'boxes' ],
    [ 'a box with no seoName', { boxes: { ...body().boxes, gain: { patchId: PATCH_A, name: 'Gain' } } }, 'boxes' ],
    [ 'a box that is not an object', { boxes: { ...body().boxes, gain: 'x' } }, 'boxes' ],
  ])('refuses %s', async (title, change, field) => {
    const { status, body: answer } = await create(body(change));
    expect(status).toBe(400);
    expect(answer).toMatchObject({ success: false, type: 'not_valid', field });
  });

  it('refuses a chain of more than 32 boxes', async () => {
    const b = body();
    b.descriptor.chain = Array.from({ length: 33 }, (_, i) => box('b' + i, 2, 2));
    b.descriptor.assignments = [];
    b.boxes = Object.fromEntries(b.descriptor.chain.map(c => [ c.id, { patchId: PATCH_A, seoName: 'x', name: 'x' } ]));
    const { status, body: answer } = await create(b);
    expect(status).toBe(400);
    expect(answer.field).toBe('descriptor');
  });

  it('stores only the known fields of a box reference', async () => {
    const b = body();
    b.boxes.gain.extra = 'x';
    const saved = (await create(b)).body.result;
    expect(saved.boxes.gain).toEqual({ patchId: PATCH_A, seoName: 'Gain', name: 'Gain' });
  });

  it('stops at 100 compositions', async () => {
    const [ user ] = await api.db.get('users').find({ wpUserId: 7 });
    const filler = Array.from({ length: 100 }, () => ({ userId: String(user._id), name: 'x', descriptor: body().descriptor, boxes: body().boxes, updatedAt: new Date() }));
    await Promise.all(filler.map(doc => api.db.get('compositions').insert(doc)));
    const refused = await create(body());
    expect(refused.status).toBe(409);
    expect((await create(body(), bob)).status).toBe(201);
  });
});
