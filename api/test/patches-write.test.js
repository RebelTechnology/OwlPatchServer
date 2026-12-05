// Creating, updating and deleting patches: POST /patches, PUT and DELETE /patch/:id.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, PUBLIC_BASE_URL, startApi } from './helpers/harness.js';

let api;
let alice; // cookie of a normal user, WordPress id 7
let bob; // cookie of another normal user, WordPress id 8
let admin; // cookie of an administrator, WordPress id 1

const create = (patch, opts = {}) => api.request('POST', '/patches', { body: { patch }, ...opts });
// PUT needs `author` in the body (it is required by validation, then overwritten for non-administrators).
const update = (id, patch, opts = {}) => api.request('PUT', `/patch/${id}`, { body: { patch: { author: { wordpressId: 7 }, ...patch } }, ...opts });
const stored = async id => api.collection.findOne({ _id: id });

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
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

  it('saves the patch, returns it with its id, seoName and url, and fills in defaults', async () => {
    const before = Date.now();
    const { status, body } = await create({ name: 'My Patch! v2', description: 'd', instructions: 'i' }, { cookie: alice });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, message: 'New patch saved.', seoName: 'My_Patch_v2' });
    expect(body._id).toMatch(/^[0-9a-f]{24}$/);
    expect(body.url).toBe(`${PUBLIC_BASE_URL}/patch/My_Patch_v2`);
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
      name: '  padded  ', description: ' d ', instructions: 'i', tags: [' a ', 'b'], published: '0',
      inputs: '2', outputs: 1, cycles: 12, bytes: 99, evil: 'x', soundcloud: ['https://soundcloud.com/a/b'],
      github: ['https://github.com/o/r/blob/master/F.hpp'],
    }, { cookie: alice });
    expect(body.patch).toMatchObject({
      name: 'padded', description: 'd', tags: ['a', 'b'], published: false, inputs: 2, outputs: 1,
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

  it('refuses published: true with the publish_checks 422, as PUT does (issue33)', async () => {
    const { status, body } = await create({ name: 'p', description: 'd', instructions: 'i', published: true }, { cookie: alice });
    expect(status).toBe(422);
    expect(body).toMatchObject({ success: false, type: 'publish_checks' });
    expect(body.failures.map(f => f.id)).toEqual([ 'parameters', 'sysex' ]);
    expect(await api.collection.findOne({ name: 'p' })).toBeNull();
    const named = await create({ name: 'q', description: 'd', instructions: 'i', published: '1',
      parameters: [ { id: 0, name: 'Cutoff', io: 'input', type: 'float' } ] }, { cookie: alice });
    expect(named.status).toBe(422); // no build can exist yet
    expect(named.body.failures.map(f => f.id)).toEqual([ 'sysex' ]);
    expect((await create({ name: 'r', description: 'd', instructions: 'i', published: false }, { cookie: alice })).status).toBe(200);
  });

  it('requires a description and instructions for a published patch', async () => {
    const noDescription = await create({ name: 'p', published: true, instructions: 'i' }, { cookie: alice });
    expect(noDescription.status).toBe(400);
    expect(noDescription.body).toMatchObject({ success: false, type: 'field_required', field: 'description' });
    const noInstructions = await create({ name: 'p', published: true, description: 'd' }, { cookie: alice });
    expect(noInstructions.body).toMatchObject({ type: 'field_required', field: 'instructions' });
  });

  describe('author policy', () => {
    it('is the logged-in user for an ordinary user, whatever the body says', async () => {
      const { body } = await create({ name: 'p', author: { wordpressId: 8, name: 'Bob' } }, { cookie: alice });
      expect(body.patch.author).toEqual({ wordpressId: 7 });
    });

    it('is the administrator when the administrator gives none', async () => {
      const { body } = await create({ name: 'p' }, { cookie: admin });
      expect(body.patch.author).toEqual({ wordpressId: 1 });
    });

    it('can be set by an administrator to an existing user', async () => {
      const { status, body } = await create({ name: 'p', author: { wordpressId: 8 } }, { cookie: admin });
      expect(status).toBe(200);
      expect(body.patch.author).toEqual({ wordpressId: 8 });
    });

    it('is refused when an administrator names a user that does not exist', async () => {
      const { status, body } = await create({ name: 'p', author: { wordpressId: 999 } }, { cookie: admin });
      expect(status).toBe(400);
      expect(body).toMatchObject({ field: 'author', type: 'not_valid', message: 'Unknown author.' });
      expect(api.collection.docs).toHaveLength(0);
    });

  });

  describe('server-owned and administrator-only fields', () => {
    it('creationTimeUtc is set to now for an ordinary user', async () => {
      const { body } = await create({ name: 'p', creationTimeUtc: 1000 }, { cookie: alice });
      expect(body.patch.creationTimeUtc).toBeGreaterThan(1000);
    });

    it('creationTimeUtc is kept when an administrator sets it', async () => {
      const { body } = await create({ name: 'p', creationTimeUtc: '1000' }, { cookie: admin });
      expect(body.patch.creationTimeUtc).toBe(1000);
    });

    it('ignores downloadCount and starList from the body on create (the server owns them)', async () => {
      const { body } = await create({ name: 'p', downloadCount: 500, starList: [{ userId: 3, timeStamp: 1 }] }, { cookie: alice });
      expect(body.patch.downloadCount).toBe(0);
      expect(body.patch.starList).toEqual([]);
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
      for (const [i, type] of ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul', 'maximilian', 'pdlang', 'FAUST', 'PdLang'].entries()) {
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

    describe('starList (server owns it on create)', () => {
      it('is ignored on create whatever the body holds, valid or not', async () => {
        const bad = await create({ name: 'p-bad-stars', starList: [{ userId: 'x' }] }, { cookie: alice });
        expect(bad.status).toBe(200);
        expect(bad.body.patch.starList).toEqual([]);
        const good = await create({ name: 'p-stars', starList: [{ userId: 3, timeStamp: 'x' }, { userId: 4, timeStamp: 9 }] }, { cookie: alice });
        expect(good.body.patch.starList).toEqual([]);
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
    const { body } = await create({ name: 'Mine', description: 'd', instructions: 'i', tags: ['a'] }, { cookie: alice });
    id = body._id;
    await api.collection.update({ _id: id }, { $set: { published: true } }); // POST creates private (issue33)
  });

  it('requires authentication', async () => {
    const { status, body } = await update(id, { _id: id, name: 'Mine' });
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied (1).');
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

