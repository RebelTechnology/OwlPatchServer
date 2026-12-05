// The optional author profile: blurb, website and avatar, set by the user on themselves only,
// returned with the user, the author of a patch and /me.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

let api;
let alice; // user 7
let bob; // user 8
let admin; // user 1

const PNG = Buffer.concat([ Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]), Buffer.alloc(32, 1) ]);
const JPEG = Buffer.concat([ Buffer.from([ 0xff, 0xd8, 0xff, 0xe0 ]), Buffer.alloc(32, 2) ]);
const avatarForm = (content, name = 'me.png', field = 'avatar') => {
  const data = new FormData();
  data.append(field, new Blob([ content ]), name);
  return data;
};
const putProfile = (id, body, cookie) => api.request('PUT', `/users/${id}/profile`, { body, cookie });
const postAvatar = (id, content, cookie, name) => api.request('POST', `/users/${id}/avatar`, { form: avatarForm(content, name), cookie });
const avatarDir = () => path.join(api.uploadsDir, 'avatars');
const avatarFiles = () => (fs.existsSync(avatarDir()) ? fs.readdirSync(avatarDir()) : []);

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7, displayName: 'Alice' });
  bob = api.addUser('bob', { id: 8, displayName: 'Bob' });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  await api.collection.remove({});
  await api.users.docs.forEach(u => { delete u.blurb; delete u.website; delete u.soundcloud; delete u.bandcamp; delete u.github; delete u.community; delete u.avatar; });
});

describe('PUT /users/:id/profile', () => {
  it('stores the blurb and the website and returns them', async () => {
    const { status, body } = await putProfile(7, { blurb: '  Makes delays.\nAnd reverbs. ', website: 'https://example.com/me' }, alice);
    expect(status).toBe(200);
    expect(body.result).toEqual({ wpUserId: 7, name: 'Alice', blurb: 'Makes delays.\nAnd reverbs.', website: 'https://example.com/me' });
    expect((await api.request('GET', '/users/7')).body.result.blurb).toBe('Makes delays.\nAnd reverbs.');
  });

  it('changes only the fields sent, and clears one with an empty string or null', async () => {
    await putProfile(7, { blurb: 'Hello', website: 'http://example.com' }, alice);
    expect((await putProfile(7, { blurb: 'Changed' }, alice)).body.result).toMatchObject({ blurb: 'Changed', website: 'http://example.com' });
    const cleared = await putProfile(7, { blurb: '', website: null }, alice);
    expect(cleared.body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('refuses a blurb that is too long, not text, or has control characters', async () => {
    const long = await putProfile(7, { blurb: 'x'.repeat(501) }, alice);
    expect(long.status).toBe(400);
    expect(long.body).toMatchObject({ type: 'not_valid', field: 'blurb' });
    expect((await putProfile(7, { blurb: 'x'.repeat(500) }, alice)).status).toBe(200);
    expect((await putProfile(7, { blurb: 42 }, alice)).status).toBe(400);
    expect((await putProfile(7, { blurb: 'a\u0000b' }, alice)).status).toBe(400);
  });

  it('accepts only http and https websites', async () => {
    for (const website of [ 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'example.com', '//example.com',
      'https://user:pw@example.com', 'https://exa mple.com', 'https://example.com/"onclick=', 'https://' + 'a'.repeat(300) + '.com', 5 ]) {
      const { status, body } = await putProfile(7, { website }, alice);
      expect([ status, body.field ], String(website)).toEqual([ 400, 'website' ]);
    }
    expect((await putProfile(7, { website: 'HTTPS://Example.com/a?b=c#d' }, alice)).status).toBe(200);
  });

  it('stores the SoundCloud and Bandcamp links, returns them, and clears them when empty', async () => {
    const links = { soundcloud: 'https://soundcloud.com/alice', bandcamp: 'https://alice.bandcamp.com/album/x' };
    const { status, body } = await putProfile(7, links, alice);
    expect(status).toBe(200);
    expect(body.result).toEqual({ wpUserId: 7, name: 'Alice', ...links });
    expect((await api.request('GET', '/users/7')).body.result).toMatchObject(links);
    expect((await api.request('GET', '/me', { cookie: alice })).body).toMatchObject(links);
    expect((await putProfile(7, { blurb: 'x' }, alice)).body.result).toMatchObject(links); // untouched
    const cleared = await putProfile(7, { soundcloud: '  ', bandcamp: null }, alice);
    expect(cleared.body.result).toEqual({ wpUserId: 7, name: 'Alice', blurb: 'x' });
  });

  it('accepts SoundCloud links only on soundcloud.com over https', async () => {
    for (const soundcloud of [ 'https://soundcloud.com/a', 'https://www.soundcloud.com/a/sets/b?x=1', 'https://SoundCloud.com/a' ]) {
      expect((await putProfile(7, { soundcloud }, alice)).status, soundcloud).toBe(200);
    }
    for (const soundcloud of [ 'http://soundcloud.com/a', 'soundcloud.com/a', 'HTTPS://soundcloud.com/a', 'https://evilsoundcloud.com/a',
      'https://soundcloud.com.evil.org/a', 'https://evil.org/soundcloud.com', 'https://m.soundcloud.com/a', 'https://bandcamp.com/a',
      'https://soundcloud.com@evil.org/a', 'https://user:pw@soundcloud.com/a', 'https://evil.org\\@soundcloud.com/a',
      'https://soundcloud.com:8443/a', 'https://soundcloud.com./a', 'javascript:alert(1)', 'https://soundcloud.com/"x', 'https://soundcloud.com/a b',
      'https://soundcloud.com/' + 'a'.repeat(300), 5, {}, [] ]) {
      const { status, body } = await putProfile(7, { soundcloud }, alice);
      expect([ status, body.field ], String(soundcloud)).toEqual([ 400, 'soundcloud' ]);
    }
  });

  it('accepts Bandcamp links only on bandcamp.com or a subdomain over https', async () => {
    for (const bandcamp of [ 'https://bandcamp.com/alice', 'https://alice.bandcamp.com', 'https://a-b.c.bandcamp.com/track/x' ]) {
      expect((await putProfile(7, { bandcamp }, alice)).status, bandcamp).toBe(200);
    }
    for (const bandcamp of [ 'http://alice.bandcamp.com', 'https://evilbandcamp.com', 'https://alice.bandcamp.com.evil.org', 'https://bandcamp.com.evil.org',
      'https://evil.org/bandcamp.com', 'https://.bandcamp.com', 'https://alice.bandcamp.com@evil.org', 'https://u@alice.bandcamp.com',
      'https://soundcloud.com/a', 'ftp://alice.bandcamp.com', 'https://alice.bandcamp.com/' + 'a'.repeat(300), 7 ]) {
      const { status, body } = await putProfile(7, { bandcamp }, alice);
      expect([ status, body.field ], String(bandcamp)).toEqual([ 400, 'bandcamp' ]);
    }
  });

  it('stores the GitHub link, returns it with the author and /me, and clears it when empty', async () => {
    const github = 'https://github.com/alice/delays/issues/3';
    const { status, body } = await putProfile(7, { github }, alice);
    expect([ status, body.result ]).toEqual([ 200, { wpUserId: 7, name: 'Alice', github } ]);
    expect((await api.request('GET', '/users/7')).body.result.github).toBe(github);
    expect((await api.request('GET', '/me', { cookie: alice })).body.github).toBe(github);
    expect((await putProfile(7, { github: ' ' }, alice)).body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('accepts a GitHub link only on github.com over https', async () => {
    for (const github of [ 'https://github.com/a', 'https://www.github.com/a/b/blob/main/x.cpp', 'https://github.com/' ]) {
      expect((await putProfile(7, { github }, alice)).status, github).toBe(200);
    }
    for (const github of [ 'http://github.com/a', 'github.com/a', 'HTTPS://github.com/a', 'https://evilgithub.com/a', 'https://github.com.evil.org/a',
      'https://gist.github.com/a', 'https://evil.org/github.com', 'https://github.com@evil.org/a', 'https://u:pw@github.com/a',
      'https://github.com:8443/a', 'javascript:alert(1)', 'https://github.com/"x', 'https://github.com/a b', 'https://github.com/' + 'a'.repeat(300), 5, {} ]) {
      const { status, body } = await putProfile(7, { github }, alice);
      expect([ status, body.field ], String(github)).toEqual([ 400, 'github' ]);
    }
  });

  it('stores the community username as the name only, returns it, and clears it when empty', async () => {
    const { status, body } = await putProfile(7, { community: ' alice_1.x-y ' }, alice);
    expect([ status, body.result ]).toEqual([ 200, { wpUserId: 7, name: 'Alice', community: 'alice_1.x-y' } ]);
    expect((await api.request('GET', '/users/7')).body.result.community).toBe('alice_1.x-y');
    expect((await api.request('GET', '/me', { cookie: alice })).body.community).toBe('alice_1.x-y');
    expect((await putProfile(7, { community: '' }, alice)).body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('accepts a community username of letters, digits, underscore, dot and hyphen up to 40 characters', async () => {
    for (const community of [ 'a', 'Alice_1', 'a.b-c', 'x'.repeat(40) ]) {
      expect((await putProfile(7, { community }, alice)).status, community).toBe(200);
    }
    for (const community of [ 'a b', 'a/b', 'https://community.rebeltech.org/u/a', '../x', 'a?b=1', 'a#b', 'a@b', '<b>', 'é', 'x'.repeat(41), 5, {}, [] ]) {
      const { status, body } = await putProfile(7, { community }, alice);
      expect([ status, body.field ], String(community)).toEqual([ 400, 'community' ]);
    }
  });

  it('only the owner can write the community username', async () => {
    const body = { community: 'alice' };
    expect((await putProfile(7, body)).status).toBe(401);
    expect((await putProfile(7, body, bob)).status).toBe(401);
    expect((await putProfile(7, body, admin)).status).toBe(401);
    expect((await api.request('GET', '/users/7')).body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('only the owner can write the GitHub link', async () => {
    const body = { github: 'https://github.com/alice' };
    expect((await putProfile(7, body)).status).toBe(401);
    expect((await putProfile(7, body, bob)).status).toBe(401);
    expect((await putProfile(7, body, admin)).status).toBe(401);
    expect((await api.request('GET', '/users/7')).body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('only the owner can write the links: 401 anonymous, 401 for another user and an administrator', async () => {
    const body = { soundcloud: 'https://soundcloud.com/alice', bandcamp: 'https://alice.bandcamp.com' };
    expect((await putProfile(7, body)).status).toBe(401);
    expect((await putProfile(7, body, bob)).status).toBe(401);
    expect((await putProfile(7, body, admin)).status).toBe(401);
    expect((await api.request('GET', '/users/7')).body.result).toEqual({ wpUserId: 7, name: 'Alice' });
  });

  it('keeps the blurb as text: nothing is interpreted', async () => {
    const { body } = await putProfile(7, { blurb: '<script>alert(1)</script> & more' }, alice);
    expect(body.result.blurb).toBe('<script>alert(1)</script> & more');
  });

  it('is for the user themselves: not another user, not an administrator, not anonymous', async () => {
    await putProfile(7, { blurb: 'Mine' }, alice);
    const other = await putProfile(7, { blurb: 'Taken' }, bob);
    expect([ other.status, other.body.message ]).toEqual([ 401, 'You are not authorized to edit this profile.' ]);
    expect((await putProfile(7, { blurb: 'Taken' }, admin)).status).toBe(401);
    const anonymous = await putProfile(7, { blurb: 'Taken' });
    expect([ anonymous.status, anonymous.body.message ]).toEqual([ 401, 'Access denied.' ]);
    expect((await api.request('GET', '/users/7')).body.result.blurb).toBe('Mine');
  });

  it('needs X-Requested-With and a well formed id; ignores other fields', async () => {
    expect((await api.request('PUT', '/users/7/profile', { body: { blurb: 'x' }, cookie: alice, csrf: false })).status).toBe(403);
    expect((await putProfile('abc', { blurb: 'x' }, alice)).status).toBe(400);
    const { body } = await putProfile(7, { displayName: 'Mallory', isAdmin: true, wpUserId: 1 }, alice);
    expect(body.result).toEqual({ wpUserId: 7, name: 'Alice' });
    expect((await api.request('GET', '/me', { cookie: alice })).body.isAdmin).toBe(false);
  });
});

describe('avatar', () => {
  it('stores an image under the uploads, serves it with its sniffed type, and returns its URL', async () => {
    const { status, body } = await postAvatar(7, PNG, alice, 'me.png');
    expect(status).toBe(200);
    expect(body.result.avatarUrl).toMatch(/^\/api\/users\/7\/avatar\?v=[a-f0-9]{16}$/);
    expect(avatarFiles()).toHaveLength(1);
    expect(avatarFiles()[0]).toMatch(/^7-[a-f0-9]{16}\.png$/);
    const served = await api.request('GET', '/users/7/avatar');
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('trusts the bytes, not the name: HTML, SVG and scripts are refused whatever they are called', async () => {
    for (const content of [ '<html><script>alert(1)</script></html>', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', 'GIF' ]) {
      const { status, body } = await postAvatar(7, content, alice, 'me.png');
      expect([ status, body.field ]).toEqual([ 400, 'avatar' ]);
    }
    expect(avatarFiles()).toEqual([]);
  });

  it('is stored with the type found in its bytes, not the one in the name', async () => {
    await postAvatar(7, JPEG, alice, 'me.html');
    expect(avatarFiles()[0]).toMatch(/\.jpg$/);
    expect((await api.request('GET', '/users/7/avatar')).headers.get('content-type')).toBe('image/jpeg');
  });

  it('refuses an image over the size limit', async () => {
    const { status, body } = await postAvatar(7, Buffer.concat([ PNG, Buffer.alloc(200000) ]), alice);
    expect([ status, body.field ]).toEqual([ 400, 'avatar' ]);
    expect(avatarFiles()).toEqual([]);
  });

  it('refuses a request without the avatar part', async () => {
    const none = await api.request('POST', '/users/7/avatar', { form: avatarForm(PNG, 'me.png', 'files'), cookie: alice });
    expect([ none.status, none.body.message ]).toEqual([ 400, 'No avatar uploaded.' ]);
    const notMultipart = await api.request('POST', '/users/7/avatar', { body: {}, cookie: alice });
    expect(notMultipart.status).toBe(400);
  });

  it('replaces the previous file, and delete removes it', async () => {
    await postAvatar(7, PNG, alice);
    await postAvatar(7, JPEG, alice);
    expect(avatarFiles()).toHaveLength(1);
    expect(avatarFiles()[0]).toMatch(/\.jpg$/);
    const removed = await api.request('DELETE', '/users/7/avatar', { cookie: alice });
    expect(removed.status).toBe(200);
    expect(removed.body.result.avatarUrl).toBeUndefined();
    expect(avatarFiles()).toEqual([]);
    expect((await api.request('GET', '/users/7/avatar')).status).toBe(404);
  });

  it('is for the user themselves only', async () => {
    expect((await postAvatar(7, PNG, bob)).status).toBe(401);
    expect((await postAvatar(7, PNG, admin)).status).toBe(401);
    expect((await postAvatar(7, PNG)).status).toBe(401);
    await postAvatar(7, PNG, alice);
    expect((await api.request('DELETE', '/users/7/avatar', { cookie: bob })).status).toBe(401);
    expect((await api.request('DELETE', '/users/7/avatar')).status).toBe(401);
    expect(avatarFiles()).toHaveLength(1);
  });
});

describe('the profile with the author', () => {
  it('is returned by /me, /users/:id, /authors and the author of a patch', async () => {
    await putProfile(7, { blurb: 'Hi', website: 'https://example.com' }, alice);
    await postAvatar(7, PNG, alice);
    const created = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Mine', description: 'd', instructions: 'i' } } });
    await api.collection.update({ _id: created.body._id }, { $set: { published: true } }); // POST creates private (issue33)
    const profile = { blurb: 'Hi', website: 'https://example.com', avatarUrl: expect.stringMatching(/^\/api\/users\/7\/avatar\?v=/) };

    expect((await api.request('GET', '/me', { cookie: alice })).body).toMatchObject({ loggedIn: true, wpUserId: 7, ...profile });
    expect((await api.request('GET', '/users/7')).body.result).toMatchObject({ wpUserId: 7, name: 'Alice', ...profile });
    const authors = (await api.request('GET', '/authors')).body.result;
    expect(authors.find(a => a.wordpressId === 7)).toMatchObject({ name: 'Alice', ...profile });
    const patch = (await api.request('GET', `/patch/${created.body._id}`)).body.result;
    expect(patch.author).toMatchObject({ wordpressId: 7, name: 'Alice', ...profile });
  });

  it('is not stored in the patch when the patch is saved again', async () => {
    await putProfile(7, { blurb: 'Hi' }, alice);
    const created = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Mine' } } });
    const read = (await api.request('GET', `/patch/${created.body._id}`)).body.result;
    await api.request('PUT', `/patch/${created.body._id}`, { cookie: alice, body: { patch: read } });
    const stored = await api.collection.findOne({ name: 'Mine' });
    expect(stored.author).toEqual({ wordpressId: 7 });
  });

  it('answers 404 for an unknown user', async () => {
    expect((await api.request('GET', '/users/999')).status).toBe(404);
    expect((await api.request('GET', '/users/abc')).status).toBe(400);
  });
});
