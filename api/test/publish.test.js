// Publish validation (DEL10) on PUT /patch/:id, and the patch licence (DEL18).
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // WordPress user 7, owns the patches
let bob; // WordPress user 8

const NAMED = [ { id: 0, name: 'Cutoff', io: 'input', type: 'float' } ];
const complete = { description: 'A delay', instructions: 'Turn A', parameters: NAMED, published: true };

const seed = (overrides = {}) => api.collection.insert(patchFixture({
  name: 'Draft', seoName: 'Draft', author: { wordpressId: 7 }, published: false,
  description: '', instructions: '', parameters: [], ...overrides,
}));
const build = (name, platform = '') => fs.writeFileSync(path.join(api.dirs.sysex, `${name}${platform}.syx`), 'SYSEX');
const put = (patch, cookie = alice) => api.request('PUT', `/patch/${patch._id}`, { cookie, body: { patch: { author: { wordpressId: 7 }, ...patch } } });
const failing = body => body.failures.map(f => f.id).sort();

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(() => api.close());
beforeEach(async () => {
  await api.collection.remove({});
  fs.readdirSync(api.dirs.sysex).forEach(f => fs.unlinkSync(path.join(api.dirs.sysex, f)));
});

describe('publishing a private patch', () => {
  it('lists every failing check at once', async () => {
    const draft = await seed();
    const { status, body } = await put({ ...draft, published: true });
    expect(status).toBe(422);
    expect(body).toMatchObject({ success: false, type: 'publish_checks' });
    expect(failing(body)).toEqual([ 'description', 'instructions', 'parameters', 'sysex' ]);
    expect((await api.collection.findOne({ _id: draft._id })).published).toBe(false);
  });

  it.each([
    ['description', { description: '  ' }],
    ['instructions', { instructions: '' }],
    ['parameters', { parameters: [] }],
    ['parameters', { parameters: undefined }],
    ['parameters', { parameters: [ { id: 0, name: 'A', io: 'input', type: 'float' }, { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' } ] }],
    ['sysex', {}],
  ])('refuses when only %s fails (%j)', async (id, change) => {
    const draft = await seed({ seoName: 'Draft' });
    if (id !== 'sysex') {
      build('Draft');
    }
    const { status, body } = await put({ ...draft, ...complete, ...change });
    expect(status).toBe(422);
    expect(failing(body)).toEqual([ id ]);
  });

  it('publishes a patch that passes, with a build on any platform', async () => {
    const draft = await seed();
    build('Draft', '.owl3');
    const { status, body } = await put({ ...draft, ...complete });
    expect(status).toBe(200);
    expect(body.patch.published).toBe(true);
    expect((await api.collection.findOne({ _id: draft._id })).published).toBe(true);
  });

  it('accepts a named parameter next to default ones, or a renamed default id', async () => {
    const draft = await seed();
    build('Draft');
    const parameters = [ { id: 0, name: 'A', io: 'input', type: 'float' }, { id: 1, name: 'Mix', io: 'input', type: 'float' } ];
    expect((await put({ ...draft, ...complete, parameters })).status).toBe(200);
  });

  it('does not check a patch that stays private, is already published, or is being unpublished', async () => {
    const draft = await seed();
    expect((await put({ ...draft, published: false })).status).toBe(200);
    const live = await seed({ name: 'Live', seoName: 'Live', published: true });
    expect((await put({ ...live, published: true })).status).toBe(200);
    expect((await put({ ...live, published: false })).status).toBe(200);
  });

  it('treats "0" as private and "1" as published', async () => {
    const draft = await seed();
    expect((await put({ ...draft, published: '0' })).status).toBe(200);
    expect((await put({ ...draft, published: '1' })).status).toBe(422);
  });

  it('answers 401 to someone who may not edit the patch, without telling them the checks', async () => {
    const draft = await seed();
    const { status, body } = await put({ ...draft, published: true }, bob);
    expect(status).toBe(401);
    expect(body.failures).toBeUndefined();
  });

  it('is not blocked by the device-run badge (DEL11), which does not exist yet', async () => {
    const draft = await seed();
    build('Draft');
    expect((await put({ ...draft, ...complete, deviceRuns: [] })).status).toBe(200);
  });
});

describe('licence', () => {
  const create = patch => api.request('POST', '/patches', { cookie: alice, body: { patch } });

  it('defaults to GPL v3 for a new patch and keeps the one the author chose', async () => {
    const plain = (await create({ name: 'One' })).body;
    expect(plain.patch.licence).toBe('GPL-3.0-only');
    const chosen = (await create({ name: 'Two', licence: ' CC-BY-SA-4.0 ' })).body;
    expect(chosen.patch.licence).toBe('CC-BY-SA-4.0');
    const free = (await create({ name: 'Three', licence: 'My own terms' })).body;
    expect(free.patch.licence).toBe('My own terms');
  });

  it('round trips through PUT and GET', async () => {
    const made = (await create({ name: 'Four' })).body;
    const { status, body } = await put({ ...made.patch, licence: 'MIT' });
    expect(status).toBe(200);
    expect(body.patch.licence).toBe('MIT');
    const read = await api.request('GET', `/patch/${made._id}`);
    expect(read.body.result.licence).toBe('MIT');
    expect((await api.collection.findOne({ _id: made._id })).licence).toBe('MIT');
  });

  it('writes nothing to an existing patch that has none: no licence in, none stored', async () => {
    const old = await seed({ published: true });
    expect((await api.request('GET', `/patch/${old._id}`)).body.result.licence).toBeUndefined();
    expect((await put({ ...old })).status).toBe(200);
    expect((await api.collection.findOne({ _id: old._id })).licence).toBeUndefined();
  });

  it('refuses a licence that is not a string or is too long', async () => {
    const made = (await create({ name: 'Five' })).body;
    const number = await put({ ...made.patch, licence: 3 });
    expect(number.status).toBe(400);
    expect(number.body.field).toBe('licence');
    expect((await put({ ...made.patch, licence: 'x'.repeat(101) })).status).toBe(400);
  });
});
