// The patch's optional original author (`originalAuthor`): free text naming who wrote a ported patch first.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7, owns the patches
let bob; // user 8

const seed = (overrides = {}) => api.collection.insert(patchFixture({
  name: 'Draft', seoName: 'Draft', author: { wordpressId: 7 }, published: false, ...overrides,
}));
const put = (patch, cookie = alice) => api.request('PUT', `/patch/${patch._id}`, { cookie, body: { patch: { author: { wordpressId: 7 }, ...patch } } });
const create = (patch, cookie = alice) => api.request('POST', '/patches', { cookie, body: { patch } });

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(() => api.close());
beforeEach(() => api.collection.remove({}));

describe('patch originalAuthor', () => {
  it('is optional: a patch without one has none', async () => {
    const draft = await seed();
    expect((await put({ ...draft, name: 'Draft' })).body.patch.originalAuthor).toBeUndefined();
    expect((await create({ name: 'Plain' })).body.patch.originalAuthor).toBeUndefined();
  });

  it('is set on create and edit, trimmed, and returned by GET /patch', async () => {
    const made = (await create({ name: 'Port', originalAuthor: '  Emilie Gillet ' })).body;
    expect(made.patch.originalAuthor).toBe('Emilie Gillet');
    const edited = await put({ ...made.patch, originalAuthor: 'Mutable Instruments' });
    expect([ edited.status, edited.body.patch.originalAuthor ]).toEqual([ 200, 'Mutable Instruments' ]);
    expect((await api.request('GET', `/patch/${made._id}`)).body.result.originalAuthor).toBe('Mutable Instruments');
    expect((await api.collection.findOne({ _id: made._id })).originalAuthor).toBe('Mutable Instruments');
  });

  it('is cleared by an empty string or leaving it out', async () => {
    const made = (await create({ name: 'Clear', originalAuthor: 'Someone' })).body;
    const cleared = await put({ ...made.patch, originalAuthor: '  ' });
    expect([ cleared.status, cleared.body.patch.originalAuthor ]).toEqual([ 200, undefined ]);
    await put({ ...made.patch, originalAuthor: 'Someone' });
    const { originalAuthor, ...without } = made.patch;
    expect((await put(without)).body.patch.originalAuthor).toBeUndefined();
    expect((await api.collection.findOne({ _id: made._id })).originalAuthor).toBeUndefined();
  });

  it('is plain text of at most 100 characters', async () => {
    const made = (await create({ name: 'Strict' })).body;
    expect((await create({ name: 'Long', originalAuthor: 'a'.repeat(100) })).status).toBe(200);
    for (const originalAuthor of [ 'a'.repeat(101), '<b>Bob</b>', 'two\nlines', 5, {}, [ 'x' ], null ]) {
      const updated = await put({ ...made.patch, originalAuthor });
      expect([ updated.status, updated.body.field ], String(originalAuthor)).toEqual([ 400, 'originalAuthor' ]);
      const created = await create({ name: 'Bad', originalAuthor });
      expect([ created.status, created.body.field ], String(originalAuthor)).toEqual([ 400, 'originalAuthor' ]);
    }
    expect((await api.collection.findOne({ _id: made._id })).originalAuthor).toBeUndefined();
  });

  it('can be changed by the owner, not by anybody else', async () => {
    const draft = await seed({ originalAuthor: 'First' });
    expect((await put({ ...draft, originalAuthor: 'Second' }, bob)).status).toBe(401);
    expect((await api.collection.findOne({ _id: draft._id })).originalAuthor).toBe('First');
  });

  it('is copied to a fork', async () => {
    const original = await seed({ name: 'Original', seoName: 'Original', published: true, originalAuthor: 'Emilie Gillet' });
    const forked = await api.request('POST', `/patch/${original._id}/fork`, { cookie: bob });
    expect(forked.status).toBe(200);
    expect(forked.body.patch.originalAuthor).toBe('Emilie Gillet');
  });
});
