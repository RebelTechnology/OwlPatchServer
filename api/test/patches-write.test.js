// Creating, updating and deleting patches: POST /patches, PUT and DELETE /patch/:id.
import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_KEY, patchFixture, startApi, WORDPRESS_BASE_URL } from './helpers/harness.js';

let api;
let alice; // cookie of a normal user, WordPress id 7
let bob; // cookie of another normal user, WordPress id 8
let admin; // cookie of an administrator, WordPress id 1
let token; // the API user

const create = (patch, opts = {}) => api.request('POST', '/patches', { body: { patch }, ...opts });
// PUT needs `author` in the body (it is required by validation, then overwritten for non-administrators).
const update = (id, patch, opts = {}) => api.request('PUT', `/patch/${id}`, { body: { patch: { author: { wordpressId: 7 }, ...patch } }, ...opts });
const stored = async id => api.collection.findOne({ _id: id });

beforeAll(async () => {
  api = await startApi();
  alice = api.wordpress.addUser('alice', { id: 7 });
  bob = api.wordpress.addUser('bob', { id: 8 });
  admin = api.wordpress.addUser('root', { id: 1, admin: true });
  const nonce = 'n';
  const apiKeyHash = crypto.createHash('sha256').update(nonce + API_KEY).digest('hex');
  token = (await api.request('POST', '/session', { body: { nonce, apiKeyHash } })).body.token;
});
afterAll(() => api.close());
beforeEach(() => api.collection.remove({}));

describe('POST /patches', () => {
  it('requires authentication', async () => {
    const { status, body } = await create({ name: 'a' });
    expect(status).toBe(401);
    expect(body).toEqual({ success: false, status: 401, message: 'Access denied.' });
    expect(api.collection.docs).toHaveLength(0);
  });

  it('saves the patch, returns it with its id, seoName and WordPress url, and fills in defaults', async () => {
    const before = Date.now();
    const { status, body } = await create({ name: 'My Patch! v2', description: 'd', instructions: 'i' }, { cookie: alice });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, message: 'New patch saved.', seoName: 'My_Patch_v2' });
    expect(body._id).toMatch(/^[0-9a-f]{24}$/);
    expect(body.url).toBe(`${WORDPRESS_BASE_URL}/patch-library/patch/My_Patch_v2`);
    expect(body.patch).toMatchObject({
      _id: body._id,
      name: 'My Patch! v2',
      seoName: 'My_Patch_v2',
      author: { wordpressId: 7 },
      published: false,
      inputs: 0,
      outputs: 0,
      compilationType: 'cpp',
      github: [],
      downloadCount: 0,
      starList: [],
    });
    expect(body.patch.creationTimeUtc).toBeGreaterThanOrEqual(before);
    expect(body.patch.parameters.map(p => p.name)).toEqual(['A', 'B', 'C', 'D', 'Exp', 'Pushbutton']);
    expect(await stored(body._id)).not.toBeNull();
  });

  it('names an unnamed patch untitled-<hex>', async () => {
    const { body } = await create({ description: 'd', instructions: 'i' }, { cookie: alice });
    expect(body.patch.name).toMatch(/^untitled-[0-9a-f]+$/);
    expect(body.seoName).toMatch(/^untitled_[0-9a-f]+$/);
  });

  it('keeps only known fields, normalised', async () => {
    const { body } = await create({
      name: '  padded  ', description: ' d ', instructions: 'i', tags: [' a ', 'b'], published: '1',
      inputs: '2', outputs: 1, cycles: 12, bytes: 99, evil: 'x', soundcloud: ['https://soundcloud.com/a/b'],
      github: ['https://github.com/o/r/blob/master/F.hpp'],
    }, { cookie: alice });
    expect(body.patch).toMatchObject({
      name: 'padded', description: 'd', tags: ['a', 'b'], published: true, inputs: 2, outputs: 1,
      cycles: 12, bytes: 99, github: ['https://github.com/o/r/blob/master/F.hpp'],
    });
    expect(body.patch).not.toHaveProperty('evil');
  });

  it('treats published "0" as false', async () => {
    const { body } = await create({ name: 'p', description: 'd', instructions: 'i', published: '0' }, { cookie: alice });
    expect(body.patch.published).toBe(false);
  });

  it('checks published "0" as published, then stores it as unpublished (quirk)', async () => {
    const { status, body } = await create({ name: 'p', published: '0' }, { cookie: alice });
    expect(status).toBe(400);
    expect(body).toMatchObject({ type: 'field_required', field: 'description' });
  });

  it('rounds nothing: cycles and bytes must already be integers', async () => {
    const { status, body } = await create({ name: 'p', cycles: 12.4 }, { cookie: alice });
    expect(status).toBe(400);
    expect(body).toMatchObject({ field: 'cycles', message: 'Value must be an integer.' });
  });

  it('requires a description and instructions for a published patch', async () => {
    const noDescription = await create({ name: 'p', published: true, instructions: 'i' }, { cookie: alice });
    expect(noDescription.status).toBe(400);
    expect(noDescription.body).toMatchObject({ success: false, type: 'field_required', field: 'description' });
    const noInstructions = await create({ name: 'p', published: true, description: 'd' }, { cookie: alice });
    expect(noInstructions.body).toMatchObject({ type: 'field_required', field: 'instructions' });
  });

  describe('author', () => {
    it('is the logged-in user for an ordinary user, whatever the body says', async () => {
      const { body } = await create({ name: 'p', author: { wordpressId: 8, name: 'Bob' } }, { cookie: alice });
      expect(body.patch.author).toEqual({ wordpressId: 7 });
    });

    it('is the administrator when the administrator gives none', async () => {
      const { body } = await create({ name: 'p' }, { cookie: admin });
      expect(body.patch.author).toEqual({ wordpressId: 1 });
    });

    // The route means to trust an administrator's author.wordpressId (see its
    // comments and the backlog), but it then replaces `author` with an empty
    // object, so validation fails. Whether to make it work is a PH2 decision for
    // the operator (docs/api.md, "Target changes"); this pins what happens today.
    it('cannot be chosen by an administrator: author.wordpressId in the body is rejected', async () => {
      const { status, body } = await create({ name: 'p', author: { wordpressId: 8 } }, { cookie: admin });
      expect(status).toBe(400);
      expect(body).toMatchObject({ field: 'author', type: 'not_valid', message: 'Illegal author schema (1).' });
      expect(api.collection.docs).toHaveLength(0);
    });

    it('is "API user" for the API token', async () => {
      const { body } = await create({ name: 'p', author: { name: 'Someone else' } }, { token });
      expect(body.patch.author).toEqual({ name: 'API user' });
    });
  });

  describe('administrator-only fields', () => {
    it('creationTimeUtc is set to now for an ordinary user', async () => {
      const { body } = await create({ name: 'p', creationTimeUtc: 1000 }, { cookie: alice });
      expect(body.patch.creationTimeUtc).toBeGreaterThan(1000);
    });

    it('creationTimeUtc is kept when an administrator sets it', async () => {
      const { body } = await create({ name: 'p', creationTimeUtc: '1000' }, { cookie: admin });
      expect(body.patch.creationTimeUtc).toBe(1000);
    });

    it('published, downloadCount and creationTimeUtc are ignored for the API token', async () => {
      const { body } = await create({ name: 'p', published: true, downloadCount: 500, creationTimeUtc: 1000 }, { token });
      expect(body.patch).toMatchObject({ published: false, downloadCount: 0 });
      expect(body.patch.creationTimeUtc).toBeGreaterThan(1000);
    });

    it('downloadCount and starList are accepted from an ordinary user (not restricted today)', async () => {
      const { body } = await create({ name: 'p', downloadCount: 500, starList: [{ userId: 3, timeStamp: 1 }] }, { cookie: alice });
      expect(body.patch.downloadCount).toBe(500);
      expect(body.patch.starList).toEqual([{ userId: 3, timeStamp: 1 }]);
    });
  });

  describe('name', () => {
    it('must be unique, ignoring case', async () => {
      await create({ name: 'Taken' }, { cookie: alice });
      const { status, body } = await create({ name: 'tAKEN' }, { cookie: bob });
      expect(status).toBe(400);
      expect(body).toMatchObject({ success: false, message: 'Patch name already taken.', type: 'not_valid', field: 'name' });
    });

    it('must give a unique seoName too', async () => {
      await create({ name: 'a b' }, { cookie: alice });
      const { status, body } = await create({ name: 'a-b' }, { cookie: bob });
      expect(status).toBe(400);
      expect(body.field).toBe('name');
    });

    it('is matched literally, not as a regular expression', async () => {
      await create({ name: 'abc' }, { cookie: alice });
      const { status } = await create({ name: 'a.c' }, { cookie: alice });
      expect(status).toBe(200);
    });

    it('must be a string', async () => {
      for (const name of [5, ['a'], { a: 1 }]) {
        const { status, body } = await create({ name }, { cookie: alice });
        expect(status).toBe(400);
        expect(body).toMatchObject({ field: 'name', type: 'not_valid' });
      }
    });

    it('can be at most 255 characters', async () => {
      const { status, body } = await create({ name: 'x'.repeat(256) }, { cookie: alice });
      expect(status).toBe(400);
      expect(body).toMatchObject({ field: 'name', type: 'not_valid' });
      expect((await create({ name: 'x'.repeat(255) }, { cookie: alice })).status).toBe(200);
    });

  });

  describe('validation', () => {
    const invalid = async (patch, field, messageIncludes) => {
      const { status, body } = await create({ name: 'valid', ...patch }, { cookie: alice });
      expect(status).toBe(400);
      expect(body).toMatchObject({ success: false, status: 400, type: 'not_valid', field });
      if (messageIncludes) {
        expect(body.message).toContain(messageIncludes);
      }
      expect(api.collection.docs).toHaveLength(0);
      return body;
    };

    it('rejects an unknown compilationType', () => invalid({ compilationType: 'java' }, 'compilationType'));
    it('accepts every known compilationType, in any case', async () => {
      for (const [i, type] of ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul', 'maximilian', 'FAUST'].entries()) {
        const { status, body } = await create({ name: `patch ${i}`, compilationType: type }, { cookie: alice });
        expect(status).toBe(200);
        expect(body.patch.compilationType).toBe(type);
      }
    });
    it('rejects inputs and outputs above 2', async () => {
      await invalid({ inputs: 3 }, 'inputs');
      await invalid({ outputs: 3 }, 'outputs');
    });
    it('rejects a description over 1023 characters', () => invalid({ description: 'x'.repeat(1024) }, 'description', '1023'));
    it('rejects instructions over 1023 characters', () => invalid({ instructions: 'x'.repeat(1024) }, 'instructions', '1023'));
    it('rejects tags that are not an array of strings', async () => {
      await invalid({ tags: 'delay' }, 'tags');
      const body = await invalid({ tags: ['ok', 5] }, 'tags');
      expect(body.index).toBe(1);
    });
    it('rejects negative or fractional cycles and bytes', async () => {
      await invalid({ cycles: -1 }, 'cycles');
      await invalid({ cycles: 1.5 }, 'cycles', 'integer');
      await invalid({ bytes: -1 }, 'bytes');
    });
    it('rejects a SoundCloud link that is not a track, and says which one', async () => {
      const body = await invalid({ soundcloud: ['https://soundcloud.com/a/b', 'https://example.com/a/b'] }, 'soundcloud');
      expect(body.index).toBe(1);
    });

    describe('parameters', () => {
      it('need id, name, io and type', async () => {
        await invalid({ parameters: [{ id: 0, name: 'A', io: 'input' }] }, 'parameters', '"type"');
        await invalid({ parameters: [{ id: '0', name: 'A', io: 'input', type: 'float' }] }, 'parameters', '"id"');
      });
      it('limit io to input and output, and type to bool and float', async () => {
        await invalid({ parameters: [{ id: 0, name: 'A', io: 'both', type: 'float' }] }, 'parameters', 'input,output');
        await invalid({ parameters: [{ id: 0, name: 'A', io: 'input', type: 'int' }] }, 'parameters', 'bool,float');
      });
      it('keep only those four properties', async () => {
        const { body } = await create({ name: 'p', parameters: [{ id: 3, name: ' Gain ', io: 'input', type: 'float', extra: 1 }] }, { cookie: alice });
        expect(body.patch.parameters).toEqual([{ id: 3, name: 'Gain', io: 'input', type: 'float' }]);
      });
    });

    describe('github (source file URLs)', () => {
      it('accepts GitHub blob URLs and files hosted by rebeltech.org', async () => {
        const urls = [
          'https://github.com/pingdynasty/OwlPatches/blob/master/PhaserPatch.hpp',
          'https://www.rebeltech.org/wp-content/uploads/patch-files/563b9a3031062254525b5831/Gain.hpp',
          'https://www.rebeltech.org/wp-content/uploads/patch-files/tmp-abc123/Gain.hpp',
        ];
        const { status, body } = await create({ name: 'p', github: urls }, { cookie: alice });
        expect(status).toBe(200);
        expect(body.patch.github).toEqual(urls);
      });
      it('rejects other hosts', () => invalid({ github: ['https://example.com/a.hpp'] }, 'github', 'Host Error'));
      it('rejects other protocols', () => invalid({ github: ['ftp://github.com/o/r/blob/m/a.hpp'] }, 'github', 'protocol'));
      it('rejects a GitHub URL that is not a blob', () => invalid({ github: ['https://github.com/o/r'] }, 'github', 'GitHub blob'));
      it('rejects an own-host URL outside patch-files', () => invalid({ github: ['https://www.rebeltech.org/wp-content/uploads/other/a.hpp'] }, 'github', 'hosted on our servers'));
      it('rejects a non-string entry, and says which entry', async () => {
        const body = await invalid({ github: ['https://github.com/o/r/blob/m/a.hpp', 5] }, 'github');
        expect(body.index).toBe(1);
      });
    });

    describe('starList', () => {
      it('needs a numeric userId on every star', () => invalid({ starList: [{ userId: 'x' }] }, 'starList', 'userId'));
      it('drops a non-numeric timeStamp from a star but keeps the star', async () => {
        const { body } = await create({ name: 'p', starList: [{ userId: 3, timeStamp: 'x' }, { userId: 4, timeStamp: 9 }] }, { cookie: alice });
        expect(body.patch.starList).toEqual([{ userId: 4, timeStamp: 9 }]);
      });
    });
  });

  describe('request body', () => {
    it('is limited to 100 kB of JSON (body-parser default)', async () => {
      const { status, body } = await create({ name: 'p', description: 'x'.repeat(150 * 1024) }, { cookie: alice });
      expect(status).toBe(413);
      expect(body.message).toMatch(/too large/i);
    });

    it('answers malformed JSON with 400', async () => {
      const { status } = await api.request('POST', '/patches', { body: '{"patch":', raw: true, cookie: alice });
      expect(status).toBe(400);
    });

    it('with no patch in it saves an unnamed draft', async () => {
      const { status, body } = await api.request('POST', '/patches', { body: {}, cookie: alice });
      expect(status).toBe(200);
      expect(body.patch.name).toMatch(/^untitled-/);
    });
  });
});

describe('PUT /patch/:id', () => {
  let id;
  beforeEach(async () => {
    const { body } = await create({ name: 'Mine', description: 'd', instructions: 'i', published: true, tags: ['a'] }, { cookie: alice });
    id = body._id;
  });

  it('requires authentication', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Mine' });
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied (1).');
  });

  it('is not allowed for the API token', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Mine' }, { token });
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied (2).');
  });

  it('updates the owner\'s patch and returns it', async () => {
    const original = await stored(id);
    const { status, body } = await update(id, { _id: id, name: 'Renamed', description: 'new', instructions: 'i', published: true, tags: ['b'] }, { cookie: alice });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, message: 'Patch updated.', _id: id, seoName: 'Renamed' });
    // The response shows the WordPress display name (here: the login) next to the id.
    expect(body.patch).toMatchObject({ name: 'Renamed', description: 'new', tags: ['b'], author: { wordpressId: 7, name: 'alice' } });
    expect((await stored(id)).author).toEqual({ wordpressId: 7 });
    expect(body.patch.creationTimeUtc).toBe(original.creationTimeUtc);
    expect((await stored(id)).name).toBe('Renamed');
  });

  it('replaces the whole patch: fields left out of the update are lost', async () => {
    await update(id, { _id: id, name: 'Mine', description: 'd', instructions: 'i' }, { cookie: alice });
    const after = await stored(id);
    expect(after).not.toHaveProperty('tags');
    expect(after.parameters).toHaveLength(6); // sanitize() puts the default parameters back
  });

  it('does not let an ordinary user change author or creation time', async () => {
    const original = await stored(id);
    const { body } = await update(id, { _id: id, name: 'Mine', author: { wordpressId: 8 }, creationTimeUtc: 5 }, { cookie: alice });
    expect((await stored(id)).author).toEqual({ wordpressId: 7 });
    expect(body.patch.creationTimeUtc).toBe(original.creationTimeUtc);
  });

  it('does not let another user edit the patch', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Stolen' }, { cookie: bob });
    expect(status).toBe(401);
    expect(body.message).toBe('You are not authorized to edit this patch.');
    expect((await stored(id)).name).toBe('Mine');
  });

  it('lets an administrator edit any patch and reassign its author and creation time', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Mine', author: { wordpressId: 8 }, creationTimeUtc: 5 }, { cookie: admin });
    expect(status).toBe(200);
    expect((await stored(id)).author).toEqual({ wordpressId: 8 });
    expect(body.patch.creationTimeUtc).toBe(5);
  });

  it('keeps the original creation time for an administrator who sends none', async () => {
    const original = await stored(id);
    const { body } = await update(id, { _id: id, name: 'Mine', author: { wordpressId: 7 } }, { cookie: admin });
    expect(body.patch.creationTimeUtc).toBe(original.creationTimeUtc);
  });

  it('refuses a name another patch already has, but not the patch\'s own', async () => {
    await create({ name: 'Other' }, { cookie: bob });
    const clash = await update(id, { _id: id, name: 'other' }, { cookie: alice });
    expect(clash.status).toBe(400);
    expect(clash.body).toMatchObject({ message: 'Patch name already taken.', field: 'name' });
    const own = await update(id, { _id: id, name: 'MINE' }, { cookie: alice });
    expect(own.status).toBe(200);
  });

  it('answers 400 for an unknown patch id', async () => {
    const { status, body } = await update('ffffffffffffffffffffffff', { _id: 'ffffffffffffffffffffffff', name: 'x' }, { cookie: alice });
    expect(status).toBe(400);
    expect(body.message).toBe('Patch not found!');
  });

  it('answers 400 when the patch has no name, or one that is not a string', async () => {
    for (const patch of [{ _id: id }, { _id: id, name: 5 }]) {
      const { status, body } = await update(id, patch, { cookie: alice });
      expect(status).toBe(400);
      expect(body).toMatchObject({ field: 'name', type: 'not_valid' });
    }
    expect((await stored(id)).name).toBe('Mine');
  });

  it('answers 400 when the patch has no _id, or a malformed one', async () => {
    const none = await update(id, { name: 'x' }, { cookie: alice });
    expect(none.status).toBe(400);
    const bad = await update(id, { _id: 'abc', name: 'x' }, { cookie: alice });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ type: 'not_valid', field: '_id' });
  });

  it('takes the patch to update from the body, not from the URL', async () => {
    const other = (await create({ name: 'Other' }, { cookie: alice })).body._id;
    const { body } = await update(other, { _id: id, name: 'Mine edited' }, { cookie: alice });
    expect(body._id).toBe(id);
    expect((await stored(other)).name).toBe('Other');
    expect((await stored(id)).name).toBe('Mine edited');
  });

  it('still validates the patch', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Mine', inputs: 9 }, { cookie: alice });
    expect(status).toBe(400);
    expect(body.field).toBe('inputs');
  });
});

describe('DELETE /patch/:id', () => {
  let id;
  beforeEach(async () => {
    id = (await create({ name: 'Mine' }, { cookie: alice })).body._id;
  });

  it('requires authentication', async () => {
    const { status, body } = await api.request('DELETE', `/patch/${id}`);
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied (1).');
  });

  it('is not allowed for the API token', async () => {
    const { status, body } = await api.request('DELETE', `/patch/${id}`, { token });
    expect(status).toBe(401);
    expect(body).toEqual({ success: false, status: 401, message: 'Access denied (2).' });
    expect(await stored(id)).not.toBeNull();
  });

  it('rejects a malformed id with 400', async () => {
    const { status, body } = await api.request('DELETE', '/patch/abc', { cookie: alice });
    expect(status).toBe(400);
    expect(body.message).toBe('Invalid patch ID.');
  });

  it('answers 404 for an unknown patch', async () => {
    const { status, body } = await api.request('DELETE', '/patch/ffffffffffffffffffffffff', { cookie: alice });
    expect(status).toBe(404);
    expect(body.message).toBe('Patch not found.');
  });

  it('does not let another user delete the patch', async () => {
    const { status, body } = await api.request('DELETE', `/patch/${id}`, { cookie: bob });
    expect(status).toBe(401);
    expect(body.message).toBe('You are not authorized to delete this patch.');
    expect(await stored(id)).not.toBeNull();
  });

  it('deletes the owner\'s patch', async () => {
    const { status, body } = await api.request('DELETE', `/patch/${id}`, { cookie: alice });
    expect(status).toBe(200);
    expect(body).toEqual({ success: true, message: 'Patch deleted successfully.' });
    expect(await stored(id)).toBeNull();
  });

  it('lets an administrator delete any patch', async () => {
    const { status } = await api.request('DELETE', `/patch/${id}`, { cookie: admin });
    expect(status).toBe(200);
    expect(await stored(id)).toBeNull();
  });
});
