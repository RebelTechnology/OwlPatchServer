// The patch's optional GitHub link (`githubUrl`, issue52): an https link on github.com, set by the owner, returned
// with the patch. Not `github`, which holds the patch's source file paths.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7, owns the patches
let bob; // user 8
let admin; // user 1

const seed = (overrides = {}) => api.collection.insert(patchFixture({
  name: 'Draft', seoName: 'Draft', author: { wordpressId: 7 }, published: false, ...overrides,
}));
const put = (patch, cookie = alice) => api.request('PUT', `/patch/${patch._id}`, { cookie, body: { patch: { author: { wordpressId: 7 }, ...patch } } });
const create = (patch, cookie = alice) => api.request('POST', '/patches', { cookie, body: { patch } });

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(() => api.collection.remove({}));

describe('patch githubUrl', () => {
  it('is optional: a patch without one has none', async () => {
    const draft = await seed();
    const { status, body } = await put({ ...draft, name: 'Draft' });
    expect(status).toBe(200);
    expect(body.patch.githubUrl).toBeUndefined();
    const made = (await create({ name: 'Plain' })).body;
    expect(made.patch.githubUrl).toBeUndefined();
  });

  it('is stored on create and on update, trimmed, and returned by GET /patch', async () => {
    const made = (await create({ name: 'Linked', githubUrl: ' https://github.com/alice/delay ' })).body;
    expect(made.patch.githubUrl).toBe('https://github.com/alice/delay');
    const edited = await put({ ...made.patch, githubUrl: 'https://github.com/alice/delay/issues/4' });
    expect([ edited.status, edited.body.patch.githubUrl ]).toEqual([ 200, 'https://github.com/alice/delay/issues/4' ]);
    expect((await api.request('GET', `/patch/${made._id}`)).body.result.githubUrl).toBe('https://github.com/alice/delay/issues/4');
    expect((await api.collection.findOne({ _id: made._id })).githubUrl).toBe('https://github.com/alice/delay/issues/4');
  });

  it('is cleared by an empty string, null or leaving it out', async () => {
    const made = (await create({ name: 'Clear', githubUrl: 'https://github.com/alice/delay' })).body;
    for (const githubUrl of [ '', '  ', null ]) {
      const reset = await put({ ...made.patch, githubUrl: 'https://github.com/alice/delay' });
      expect(reset.status).toBe(200);
      const cleared = await put({ ...made.patch, githubUrl });
      expect([ cleared.status, cleared.body.patch.githubUrl ], String(githubUrl)).toEqual([ 200, undefined ]);
      expect((await api.collection.findOne({ _id: made._id })).githubUrl).toBeUndefined();
    }
    await put({ ...made.patch, githubUrl: 'https://github.com/alice/delay' });
    const { githubUrl, ...without } = made.patch;
    expect((await put(without)).body.patch.githubUrl).toBeUndefined();
  });

  it('accepts a repository, page, file or issue link on github.com over https', async () => {
    for (const githubUrl of [ 'https://github.com/alice/delay', 'https://www.github.com/alice', 'https://github.com/alice/delay/blob/main/x.cpp',
      'https://github.com/alice/delay/issues/1', 'https://github.com/' ]) {
      expect((await create({ name: `P ${githubUrl.length}${githubUrl.slice(-4)}`, githubUrl })).status, githubUrl).toBe(200);
    }
  });

  it('refuses anything else: http, other hosts, lookalikes, userinfo, ports, other types', async () => {
    const made = (await create({ name: 'Strict' })).body;
    for (const githubUrl of [ 'http://github.com/a', 'github.com/a', 'HTTPS://github.com/a', 'ftp://github.com/a', 'https://gitlab.com/a',
      'https://evilgithub.com/a', 'https://github.com.evil.org/a', 'https://gist.github.com/a', 'https://evil.org/github.com',
      'https://github.com@evil.org/a', 'https://u:pw@github.com/a', 'https://github.com:8443/a', 'javascript:alert(1)',
      'https://github.com/"x', 'https://github.com/a b', 'https://github.com/' + 'a'.repeat(300), 5, {}, [ 'https://github.com/a' ] ]) {
      const updated = await put({ ...made.patch, githubUrl });
      expect([ updated.status, updated.body.field ], String(githubUrl)).toEqual([ 400, 'githubUrl' ]);
      const created = await create({ name: 'Bad', githubUrl });
      expect([ created.status, created.body.field ], String(githubUrl)).toEqual([ 400, 'githubUrl' ]);
    }
    expect((await api.collection.findOne({ _id: made._id })).githubUrl).toBeUndefined();
  });

  it('leaves the source file list `github` alone', async () => {
    const made = (await create({ name: 'Files', githubUrl: 'https://github.com/alice/delay' })).body;
    expect(made.patch.github).toEqual([]);
    expect((await put({ ...made.patch, github: [ 'https://github.com/alice/delay' ] })).status).toBe(400);
  });

  it('can be changed by the owner and an administrator, not by anybody else', async () => {
    const draft = await seed({ githubUrl: 'https://github.com/alice/mine' });
    const change = { ...draft, githubUrl: 'https://github.com/bob/taken' };
    expect((await put(change, bob)).status).toBe(401);
    expect((await put(change, undefined)).status).toBe(200);
    expect((await put({ ...change, githubUrl: 'https://github.com/root/fixed' }, admin)).status).toBe(200);
    expect((await api.collection.findOne({ _id: draft._id })).githubUrl).toBe('https://github.com/root/fixed');
    const refused = await seed({ name: 'Other', seoName: 'Other', githubUrl: 'https://github.com/alice/mine' });
    await put({ ...refused, githubUrl: 'https://github.com/bob/taken' }, bob);
    expect((await api.collection.findOne({ _id: refused._id })).githubUrl).toBe('https://github.com/alice/mine');
  });

  it('is not copied to a fork', async () => {
    const original = await seed({ name: 'Original', seoName: 'Original', published: true, githubUrl: 'https://github.com/alice/delay' });
    const forked = await api.request('POST', `/patch/${original._id}/fork`, { cookie: bob });
    expect(forked.status).toBe(200);
    expect(forked.body.patch.githubUrl).toBeUndefined();
  });
});
