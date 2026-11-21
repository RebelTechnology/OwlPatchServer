// The three security policy behaviours (lib/policy.js), the decided default (the opt-in switches are gone).
// This file focuses on the policy functions through the routes; patches-write (1a, 2a) and read (3) pin
// the same behaviour from the endpoint side.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7
let bob; // user 8
let admin; // user 1

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());

const create = (patch, cookie, extra = {}) => api.request('POST', '/patches', { cookie, body: { patch, ...extra } });
const update = (id, patch, cookie) => api.request('PUT', `/patch/${id}`, { cookie, body: { patch: { _id: id, author: { wordpressId: 7 }, ...patch } } });

describe('the author policy: who may set the author', () => {
  it('lets an administrator create a patch for an existing user', async () => {
    const { status, body } = await create({ name: 'for bob', author: { wordpressId: 8 } }, admin);
    expect(status).toBe(200);
    expect(body.patch.author).toEqual({ wordpressId: 8 });
  });

  it('refuses an administrator naming a user that does not exist', async () => {
    const { status, body } = await create({ name: 'for nobody', author: { wordpressId: 999 } }, admin);
    expect(status).toBe(400);
    expect(body).toMatchObject({ field: 'author', type: 'not_valid', message: 'Unknown author.' });
  });

  it('keeps everybody else as the author of what they create', async () => {
    const { body } = await create({ name: 'mine', author: { wordpressId: 8 } }, alice);
    expect(body.patch.author).toEqual({ wordpressId: 7 });
  });

  it('applies the same rules on update', async () => {
    const id = (await create({ name: 'to update' }, alice)).body._id;
    const reassigned = await update(id, { name: 'to update', author: { wordpressId: 8 } }, admin);
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.patch.author.wordpressId).toBe(8);
    const unknown = await update(id, { name: 'to update', author: { wordpressId: 999 } }, admin);
    expect(unknown.status).toBe(400);
    expect(unknown.body.field).toBe('author');
    const former = await update(id, { name: 'to update', author: { wordpressId: 7 } }, alice);
    expect(former.status).toBe(401); // the patch is bob's now
  });
});

describe('the server-owned-field policy: fields the server owns', () => {
  it('ignores downloadCount, starList and (for users) creationTimeUtc on create', async () => {
    const { body } = await create({ name: 'forged', downloadCount: 500, starList: [ { userId: 3, timeStamp: 1 } ], creationTimeUtc: 1000 }, alice);
    expect(body.patch).toMatchObject({ downloadCount: 0, starList: [] });
    expect(body.patch.creationTimeUtc).toBeGreaterThan(1000);
  });

  it('lets an administrator set creationTimeUtc, as before', async () => {
    const { body } = await create({ name: 'imported', creationTimeUtc: 1000 }, admin);
    expect(body.patch.creationTimeUtc).toBe(1000);
  });

  it('keeps the stored downloadCount and starList on update', async () => {
    const id = (await create({ name: 'counted' }, alice)).body._id;
    await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    await api.request('GET', `/builds/${id}`); // no build: no count
    await api.collection.update({ _id: id }, { $inc: { downloadCount: 5 } });
    const { body } = await update(id, { name: 'counted', downloadCount: 0, starList: [] }, alice);
    expect(body.patch.downloadCount).toBe(5);
    expect(body.patch.starList).toEqual([ { userId: 8, timeStamp: expect.any(Number) } ]);
  });
});

describe('the private-patch policy: private patches', () => {
  let ids;
  beforeAll(async () => {
    await api.collection.remove({});
    await api.collection.insert(patchFixture({ name: 'Public', seoName: 'Public', author: { wordpressId: 7 } }));
    await api.collection.insert(patchFixture({ name: 'Alice draft', seoName: 'Alice_draft', author: { wordpressId: 7 }, published: false }));
    await api.collection.insert(patchFixture({ name: 'Bob draft', seoName: 'Bob_draft', author: { wordpressId: 8 }, published: false }));
    ids = { alice: String((await api.collection.findOne({ name: 'Alice draft' }))._id) };
  });

  const listed = async cookie => (await api.request('GET', '/patches', { cookie })).body.result.map(p => p.name);

  it('lists published patches to everyone, the caller\'s own drafts to them, and nobody else\'s, admins included', async () => {
    expect(await listed()).toEqual([ 'Public' ]);
    expect(await listed(alice)).toEqual([ 'Alice draft', 'Public' ]);
    expect(await listed(bob)).toEqual([ 'Bob draft', 'Public' ]);
    // An administrator is not special in lists: their own draft plus the public ones, not everyone's drafts.
    expect(await listed(admin)).toEqual([ 'Public' ]);
  });

  it('keeps a draft retrievable by direct link for anyone, by id and by seoName', async () => {
    expect((await api.request('GET', `/patch/${ids.alice}`)).status).toBe(200);
    expect((await api.request('GET', `/patch/${ids.alice}`, { cookie: bob })).status).toBe(200);
    expect((await api.request('GET', '/patch/?seoName=Alice_draft')).status).toBe(200);
    expect((await api.request('GET', `/patch/${ids.alice}`, { cookie: alice })).status).toBe(200);
    expect((await api.request('GET', '/patch/?seoName=Alice_draft', { cookie: admin })).status).toBe(200);
  });
});
