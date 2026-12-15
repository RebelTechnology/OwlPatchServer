// Read-only routes: GET /patches, /patch, /authors, /tags.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let ids;
let zed; // session cookie of user 9, the author of the unpublished Zeta draft

beforeAll(async () => {
  api = await startApi();
  api.addUser('alice', { id: 7, displayName: 'Alice Wonder' });
  zed = api.addUser('zed', { id: 9, displayName: 'zed' });
  const insert = async doc => String((await api.collection.insert(doc))._id);
  ids = {
    reverb: await insert(patchFixture({ name: 'reverb one', seoName: 'reverb_one', author: { wordpressId: 7 }, tags: ['Reverb', 'delay'] })),
    delay: await insert(patchFixture({ name: 'Delay Two', seoName: 'Delay_Two', author: { name: 'Bob' }, tags: ['delay'] })),
    secret: await insert(patchFixture({ name: 'Zeta draft', seoName: 'Zeta_draft', author: { wordpressId: 9 }, published: false, tags: ['draft'] })),
    anon: await insert(patchFixture({ name: 'Anon', seoName: 'Anon', author: { name: 'Bob' }, tags: [], published: true })),
  };
});

afterAll(() => api.close());

describe('GET /patches', () => {
  it('returns the published patches, sorted by name ignoring case, with only the summary fields', async () => {
    const { status, body } = await api.request('GET', '/patches');
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.count).toBe(3);
    expect(body.result.map(p => p.name)).toEqual(['Anon', 'Delay Two', 'reverb one']);
    expect(Object.keys(body.result[0]).sort()).toEqual([
      '_id', 'author', 'compilationType', 'creationTimeUtc', 'description', 'downloadCount',
      'name', 'published', 'seoName', 'starList', 'tags',
    ]);
    expect(body.result[0]).not.toHaveProperty('instructions');
    expect(body.result[0]).not.toHaveProperty('github');
  });

  it('gives each summary the compilationType the build uses: the stored type, else the main file\'s extension', async () => {
    const hex = 'a'.repeat(24);
    const extra = [
      patchFixture({ name: 'x pdlang', seoName: 'x_pdlang', compilationType: 'pdlang', github: [ `/api/patch/${hex}/files/Main.pd` ] }),
      patchFixture({ name: 'x pd file', seoName: 'x_pd_file', compilationType: 'cpp', github: [ `/api/patch/${hex}/files/Drone.pd`, `/api/patch/${hex}/files/X.hpp` ] }),
      patchFixture({ name: 'x heavy', seoName: 'x_heavy', compilationType: 'heavy', github: [ `/api/patch/${hex}/files/Drone.pd` ] }),
      patchFixture({ name: 'x github faust', seoName: 'x_github_faust', compilationType: undefined, github: [ 'https://github.com/o/r/blob/master/Fx/Fx.dsp' ] }),
      patchFixture({ name: 'x no files', seoName: 'x_no_files', compilationType: undefined, github: undefined }),
    ];
    const inserted = [];
    for (const doc of extra) {
      inserted.push((await api.collection.insert(doc))._id);
    }
    try {
      const { body } = await api.request('GET', '/patches');
      const types = Object.fromEntries(body.result.filter(p => p.name.startsWith('x ')).map(p => [ p.name, p.compilationType ]));
      expect(types).toEqual({ 'x pdlang': 'pdlang', 'x pd file': 'pd', 'x heavy': 'heavy', 'x github faust': 'faust', 'x no files': 'cpp' });
      expect(body.result.find(p => p.name === 'Anon').compilationType).toBe('cpp');
      body.result.forEach(p => expect(p).not.toHaveProperty('github'));
    } finally {
      for (const _id of inserted) {
        await api.collection.remove({ _id });
      }
    }
  });

  it('excludes unpublished patches from the anonymous list (private-patch policy)', async () => {
    const { body } = await api.request('GET', '/patches');
    expect(body.result.find(p => p.name === 'Zeta draft')).toBeUndefined();
  });

  it('includes the caller\'s own unpublished patches, for My Patches (private-patch policy)', async () => {
    const { body } = await api.request('GET', '/patches', { cookie: zed });
    const names = body.result.map(p => p.name);
    expect(names).toContain('Zeta draft'); // zed's own draft
    expect(names).toEqual(['Anon', 'Delay Two', 'reverb one', 'Zeta draft']);
  });

  it('filters by author.name', async () => {
    const { body } = await api.request('GET', '/patches?author.name=Bob');
    expect(body.result.map(p => p.name)).toEqual(['Anon', 'Delay Two']);
  });

  it('filters by author.wordpressId', async () => {
    const { body } = await api.request('GET', '/patches?author.wordpressId=7');
    expect(body.result.map(p => p.name)).toEqual(['reverb one']);
  });

  it('matches nothing for an author.wordpressId that is not a number', async () => {
    const { body } = await api.request('GET', '/patches?author.wordpressId=abc');
    expect(body.count).toBe(0);
  });

  it('ignores filters it does not know, and filters given more than once', async () => {
    const unknown = await api.request('GET', '/patches?published=false');
    expect(unknown.body.count).toBe(3);
    const repeated = await api.request('GET', '/patches?author.name=Bob&author.name=x');
    expect(repeated.body.count).toBe(3);
  });

  it('matches author names literally, not as a query operator', async () => {
    const { body } = await api.request('GET', '/patches?author.name[$ne]=Bob');
    expect(body.count).toBe(3);
  });

  it('allows cross-origin reads', async () => {
    const { headers } = await api.request('GET', '/patches');
    expect(headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('GET /patch/:id and GET /patch/?seoName=', () => {
  it('returns the whole patch with the WordPress display name and no build flags set', async () => {
    const { status, body } = await api.request('GET', `/patch/${ids.reverb}`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result._id).toBe(ids.reverb);
    expect(body.result.instructions).toBe('Some instructions');
    expect(body.result.author).toEqual({ wordpressId: 7, name: 'Alice Wonder' });
    expect(body.result).toMatchObject({ sysExAvailable: false, jsAvailable: false, cAvailable: false });
  });

  it('leaves the stored author name alone for non-WordPress authors', async () => {
    const { body } = await api.request('GET', `/patch/${ids.delay}`);
    expect(body.result.author).toEqual({ name: 'Bob' });
  });

  it('reports the builds present on disk', async () => {
    fs.writeFileSync(path.join(api.dirs.sysex, 'Delay_Two.syx'), 'sysex');
    fs.writeFileSync(path.join(api.dirs.js, 'Delay_Two.min.js'), 'js');
    fs.mkdirSync(path.join(api.dirs.c, ids.delay));
    fs.writeFileSync(path.join(api.dirs.c, ids.delay, 'Delay_Two.zip'), 'zip');
    const { body } = await api.request('GET', `/patch/${ids.delay}`);
    expect(body.result).toMatchObject({ sysExAvailable: true, jsAvailable: true, cAvailable: true });
    expect(Date.parse(body.result.sysExLastUpdated)).not.toBeNaN();
    expect(Date.parse(body.result.jsLastUpdated)).not.toBeNaN();
    expect(Date.parse(body.result.cLastUpdated)).not.toBeNaN();
  });

  it('returns 404 for an unknown id', async () => {
    const { status, body } = await api.request('GET', '/patch/ffffffffffffffffffffffff');
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, status: 404, message: 'Patch not found.' });
  });

  it('looks a patch up by seoName', async () => {
    const { status, body } = await api.request('GET', '/patch/?seoName=Delay_Two');
    expect(status).toBe(200);
    expect(body.result._id).toBe(ids.delay);
  });

  it('returns 404 for an unknown seoName', async () => {
    const { status, body } = await api.request('GET', '/patch/?seoName=nope');
    expect(status).toBe(404);
    expect(body.message).toBe('Patch not found.');
  });

  it('answers a missing seoName with 400 in the standard error shape', async () => {
    const { status, body } = await api.request('GET', '/patch/');
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: 'Invalid seoName.', status: 400 });
  });

  it('answers 400 for a malformed id', async () => {
    const { status, body } = await api.request('GET', '/patch/abc');
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, status: 400, message: 'Invalid patch ID.' });
  });

  it('does not accept a seoName that is not a string', async () => {
    const { status, body } = await api.request('GET', '/patch/?seoName[$ne]=x');
    expect(status).toBe(400);
    expect(body.message).toBe('Invalid seoName.');
  });
});

// One live patch (Simple_Sampler, an unpublished draft of 2016) has no `author` field at all; the live API and
// this one answered it with a 500 (docs/bugfixes.md).
describe('a patch without an author', () => {
  let id;
  beforeAll(async () => {
    const doc = patchFixture({ name: 'No Author', seoName: 'No_Author', published: false });
    delete doc.author;
    delete doc.tags;
    id = String((await api.collection.insert(doc))._id);
  });

  it('is returned by id and by seoName, without an author', async () => {
    for (const url of [`/patch/${id}`, '/patch/?seoName=No_Author']) {
      const { status, body } = await api.request('GET', url);
      expect(status).toBe(200);
      expect(body.result._id).toBe(id);
      expect(body.result).not.toHaveProperty('author');
    }
  });

  it('may not be deleted or compiled by a user who is not an admin', async () => {
    const del = await api.request('DELETE', `/patch/${id}`, { cookie: zed });
    expect(del.status).toBe(401);
    expect(del.body.message).toBe('You are not authorized to delete this patch.');
    const compile = await api.request('PUT', `/builds/${id}`, { cookie: zed, body: { format: 'sysex' } });
    expect(compile.status).toBe(401);
    expect(compile.body.message).toBe('You are not authorized to compile this patch.');
  });
});

describe('GET /authors', () => {
  it('lists the authors of published patches, WordPress users by display name, sorted ignoring case', async () => {
    const { status, body } = await api.request('GET', '/authors');
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, count: 2 });
    expect(body.result).toEqual([
      { name: 'Alice Wonder', wordpressId: 7 },
      { name: 'Bob' },
    ]);
  });

  it('includes authors of unpublished patches with onlyForPublicPatches=0 or =false', async () => {
    for (const value of ['0', 'false']) {
      const { body } = await api.request('GET', `/authors?onlyForPublicPatches=${value}`);
      expect(body.result.map(a => a.name)).toEqual(['Alice Wonder', 'Bob', 'zed']);
    }
  });
});

describe('GET /tags', () => {
  it('lists the tags of published patches, once each, sorted ignoring case', async () => {
    const { status, body } = await api.request('GET', '/tags');
    expect(status).toBe(200);
    expect(body).toEqual({ success: true, count: 2, result: ['delay', 'Reverb'] });
  });

  it('includes the tags of unpublished patches with onlyForPublicPatches=false', async () => {
    const { body } = await api.request('GET', '/tags?onlyForPublicPatches=false');
    expect(body.result).toEqual(['delay', 'draft', 'Reverb']);
  });
});

describe('unknown routes', () => {
  it('answer 404 as JSON without leaking a stack trace', async () => {
    const { status, body } = await api.request('GET', '/nothing-here');
    expect(status).toBe(404);
    expect(body).toEqual({ message: 'Not Found', error: {} });
  });
});
