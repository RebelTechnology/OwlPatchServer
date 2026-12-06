// More like this and Fork (DEL16), and POST /patches refusing published:true (issue33).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7
let bob; // user 8
let compiles = [];
let stub;

const NAMED = [ { id: 0, name: 'Cutoff', io: 'input', type: 'float' } ];
const add = (name, overrides = {}) => api.collection.insert(patchFixture({
  name, seoName: name.replace(/[^a-z0-9]+/gi, '_'), author: { wordpressId: 7 }, tags: [], ...overrides,
}));
const related = (id, query = '', cookie) => api.request('GET', `/patch/${id}/related${query}`, { cookie });
const fork = (id, cookie) => api.request('POST', `/patch/${id}/fork`, { cookie });
const names = body => body.result.map(p => p.name);

beforeAll(async () => {
  stub = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      compiles.push(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, message: 'x', stdout: '', stderr: 'no', outputs: {} }));
    });
  });
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
  api = await startApi({ env: { COMPILER_URL: `http://127.0.0.1:${stub.address().port}` } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(async () => {
  await api.close();
  stub.closeAllConnections();
  await new Promise(resolve => stub.close(resolve));
});
beforeEach(async () => {
  compiles = [];
  await api.collection.remove({});
});

describe('GET /patch/:id/related', () => {
  it('ranks by shared tags and author, leaves out the patch and private patches, and limits', async () => {
    const me = await add('Me', { tags: [ 'delay', 'Reverb', 'lofi' ] });
    await add('Two tags', { author: { wordpressId: 9 }, tags: [ 'Delay', 'reverb' ] });
    await add('One tag', { author: { wordpressId: 9 }, tags: [ 'lofi' ] });
    await add('Author only', { tags: [ 'other' ] });
    await add('Tag and author', { tags: [ 'lofi' ] });
    await add('Private', { author: { wordpressId: 9 }, tags: [ 'delay', 'reverb', 'lofi' ], published: false });
    await add('Unrelated', { author: { wordpressId: 9 }, tags: [ 'fuzz' ] });
    const { status, body } = await related(me._id);
    expect(status).toBe(200);
    expect(names(body)).toEqual([ 'Two tags', 'Tag and author', 'One tag', 'Author only' ]);
    expect(body.result[0]).toMatchObject({ sharedTags: [ 'Delay', 'reverb' ], sameAuthor: false });
    expect(body.result[3]).toMatchObject({ sharedTags: [], sameAuthor: true });
    expect(names((await related(me._id, '?limit=2')).body)).toEqual([ 'Two tags', 'Tag and author' ]);
    expect(body.count).toBe(4);
  });

  it('breaks ties by stars, and never lists a private patch even to its owner', async () => {
    const me = await add('Me', { tags: [ 'a' ], author: { wordpressId: 5 } });
    await add('Plain', { tags: [ 'a' ], author: { wordpressId: 9 } });
    await add('Starred', { tags: [ 'a' ], author: { wordpressId: 9 }, starList: [ { userId: 1, timeStamp: 1 } ] });
    await add('Draft', { tags: [ 'a' ], published: false });
    expect(names((await related(me._id, '', alice)).body)).toEqual([ 'Starred', 'Plain' ]);
  });

  it('matches the same author by name when the patch has no wordpressId (issue79)', async () => {
    const me = await add('Me', { tags: [ 'a' ], author: { name: 'Zed' } });
    await add('Same name', { tags: [ 'other' ], author: { name: 'Zed' } });
    await add('Same name and tag', { tags: [ 'a' ], author: { name: 'Zed' } });
    await add('Other name', { tags: [ 'other' ], author: { name: 'Zoe' } });
    await add('Private same name', { tags: [ 'a' ], author: { name: 'Zed' }, published: false });
    await add('Id only', { tags: [ 'other' ], author: { wordpressId: 7 } });
    const { body } = await related(me._id);
    expect(names(body)).toEqual([ 'Same name and tag', 'Same name' ]);
    expect(body.result[1]).toMatchObject({ sameAuthor: true, sharedTags: [] });
    expect(names((await related(me._id, '?limit=1')).body)).toEqual([ 'Same name and tag' ]);
  });

  it('does not match by name when the patch has a wordpressId', async () => {
    const me = await add('Me', { tags: [ 'a' ], author: { wordpressId: 7, name: 'Zed' } });
    await add('Same name, other id', { tags: [ 'other' ], author: { wordpressId: 9, name: 'Zed' } });
    await add('Same name, no id', { tags: [ 'other' ], author: { name: 'Zed' } });
    await add('Same id', { tags: [ 'other' ], author: { wordpressId: 7, name: 'Else' } });
    expect(names((await related(me._id)).body)).toEqual([ 'Same id' ]);
  });

  it('is empty for a patch with no tags and no author, 404 for an unknown id and 400 for a bad one', async () => {
    const lone = await add('Lone', { author: undefined });
    expect((await related(lone._id)).body.result).toEqual([]);
    expect((await related('0123456789abcdef01234567')).status).toBe(404);
    expect((await related('nope')).status).toBe(400);
  });
});

describe('POST /patch/:id/fork', () => {
  const source = async (overrides = {}, extra = []) => {
    const doc = await add('Echo', {
      description: 'An echo', instructions: 'Turn A', parameters: NAMED, tags: [ 'delay' ], licence: 'MIT',
      starList: [ { userId: 3, timeStamp: 1 } ], downloadCount: 12, ...overrides,
    });
    const id = String(doc._id);
    fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
    fs.writeFileSync(path.join(api.uploadsDir, id, 'EchoPatch.hpp'), 'class EchoPatch {};');
    await api.collection.update({ _id: doc._id }, { $set: { github: [ `/api/patch/${id}/files/EchoPatch.hpp`, ...extra ] } });
    return id;
  };

  it('copies the patch to the caller as a private fork linked to the original, and queues the OWL2 build', async () => {
    const id = await source({}, [ 'https://github.com/o/r/blob/master/X.hpp' ]);
    const { status, body } = await fork(id, bob);
    expect(status).toBe(200);
    const copy = await api.collection.findOne({ _id: body._id });
    expect(copy).toMatchObject({
      name: 'Echo (fork)', seoName: 'Echo_fork_', description: 'An echo', instructions: 'Turn A', parameters: NAMED,
      tags: [ 'delay' ], licence: 'MIT', published: false, author: { wordpressId: 8 }, downloadCount: 0, starList: [],
      forkOf: { id, seoName: 'Echo', name: 'Echo' },
    });
    expect(copy.github).toEqual([ `/api/patch/${body._id}/files/EchoPatch.hpp`, 'https://github.com/o/r/blob/master/X.hpp' ]);
    expect(fs.readFileSync(path.join(api.uploadsDir, String(body._id), 'EchoPatch.hpp'), 'utf8')).toBe('class EchoPatch {};');
    expect(fs.existsSync(path.join(api.uploadsDir, id, 'EchoPatch.hpp'))).toBe(true); // the original keeps its files
  });

  it('queues the OWL2 build of the copy', async () => {
    const id = await source();
    const { body } = await fork(id, bob);
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(compiles.length).toBe(1);
    expect(JSON.stringify(compiles[0])).toContain('OWL2');
    expect(JSON.stringify(compiles[0])).toContain(Buffer.from('class EchoPatch {};').toString('base64'));
    expect(body.seoName).toBe('Echo_fork_');
  });

  it('shows the fork count on the original and the original author on the fork', async () => {
    const id = await source();
    await fork(id, bob);
    const second = await fork(id, bob);
    expect((await api.collection.findOne({ _id: second.body._id })).name).toBe('Echo (fork 2)');
    const original = (await api.request('GET', `/patch/${id}`)).body.result;
    expect(original.forkCount).toBe(2);
    expect(original.forkOf).toBeUndefined();
    const copy = (await api.request('GET', `/patch/${second.body._id}`, { cookie: bob })).body.result;
    expect(copy.forkCount).toBe(0);
    expect(copy.forkOf).toMatchObject({ _id: id, seoName: 'Echo', name: 'Echo', author: { wordpressId: 7, name: 'alice' } });
  });

  it('marks the fork of a deleted original, keeping its stored name', async () => {
    const id = await source();
    const { body } = await fork(id, bob);
    await api.collection.remove({ _id: id });
    const copy = (await api.request('GET', `/patch/${body._id}`, { cookie: bob })).body.result;
    expect(copy.forkOf).toEqual({ _id: id, seoName: 'Echo', name: 'Echo', author: null, deleted: true });
  });

  it('does not mark the fork of an existing original as deleted', async () => {
    const id = await source();
    const { body } = await fork(id, bob);
    const copy = (await api.request('GET', `/patch/${body._id}`, { cookie: bob })).body.result;
    expect(copy.forkOf.deleted).toBeUndefined();
  });

  it('keeps forkOf through an edit, and ignores one sent by a client', async () => {
    const id = await source();
    const { body } = await fork(id, bob);
    const edited = { ...(await api.request('GET', `/patch/${body._id}`, { cookie: bob })).body.result, description: 'Changed', forkOf: { _id: 'x' } };
    expect((await api.request('PUT', `/patch/${body._id}`, { cookie: bob, body: { patch: edited } })).status).toBe(200);
    expect((await api.collection.findOne({ _id: body._id })).forkOf).toEqual({ id, seoName: 'Echo', name: 'Echo' });
    const created = await api.request('POST', '/patches', { cookie: bob, body: { patch: { name: 'New', forkOf: { id, seoName: 'a', name: 'a' } } } });
    expect((await api.collection.findOne({ _id: created.body._id })).forkOf).toBeUndefined();
  });

  it('refuses anonymous users, an unknown patch, and a private patch of someone else', async () => {
    const id = await source();
    expect((await fork(id)).status).toBe(401);
    expect((await fork('0123456789abcdef01234567', bob)).status).toBe(404);
    const draft = String((await add('Draft', { published: false }))._id);
    expect((await fork(draft, bob)).status).toBe(404);
    expect((await fork(draft, alice)).status).toBe(200); // the owner may fork their own draft
    expect((await api.collection.find({ 'forkOf.id': id })).length).toBe(0);
  });
});
