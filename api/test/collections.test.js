// Collections: GET /collections, GET /collections/:slug, POST/PUT/DELETE, and the media uploads.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7, no role
let editor; // user 5, an editor
let admin; // user 1

const PNG = Buffer.concat([ Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]), Buffer.alloc(20) ]);
const MP3 = Buffer.concat([ Buffer.from('ID3'), Buffer.alloc(30) ]);

const form = files => {
  const data = new FormData();
  files.forEach(({ name, content }) => data.append('files', new Blob([ content ]), name));
  return data;
};
const upload = (files, cookie) => api.request('POST', '/collections/media', { form: form(files), cookie });
const create = (body, cookie = editor) => api.request('POST', '/collections', { body, cookie: cookie === null ? undefined : cookie });

beforeAll(async () => {
  api = await startApi({ env: { UPLOAD_MAX_COLLECTION_IMAGE_BYTES: '1000' } });
  alice = api.addUser('alice', { id: 7 });
  editor = api.addUser('ed', { id: 5, displayName: 'Ed Itor' });
  api.users.docs.find(user => user.wpUserId === 5).isEditor = true;
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  await api.db.get('collections').remove({});
  await api.collection.remove({});
});

describe('who may change collections', () => {
  it('lets administrators and editors create, update and delete', async () => {
    for (const [ cookie, title ] of [ [ admin, 'By admin' ], [ editor, 'By editor' ] ]) {
      const made = await create({ title, narrative: 'Hello', published: true }, cookie);
      expect(made.status).toBe(200);
      const { slug } = made.body.result;
      const changed = await api.request('PUT', `/collections/${slug}`, { cookie, body: { title: 'Changed', narrative: 'New', published: true } });
      expect(changed.body.result).toMatchObject({ slug, title: 'Changed', narrative: 'New' });
      expect((await api.request('DELETE', `/collections/${slug}`, { cookie })).status).toBe(200);
      expect((await api.request('GET', `/collections/${slug}`)).status).toBe(404);
    }
  });

  it('refuses anonymous and ordinary users', async () => {
    const made = (await create({ title: 'Mine', published: true })).body.result;
    for (const [ cookie, status ] of [ [ null, 401 ], [ alice, 401 ] ]) {
      expect((await create({ title: 'X' }, cookie)).status).toBe(status);
      expect((await api.request('PUT', `/collections/${made.slug}`, { cookie: cookie || undefined, body: { title: 'X' } })).status).toBe(status);
      expect((await api.request('DELETE', `/collections/${made.slug}`, { cookie })).status).toBe(status);
      expect((await upload([ { name: 'a.png', content: PNG } ], cookie || undefined)).status).toBe(status);
    }
    expect((await api.request('GET', `/collections/${made.slug}`)).body.result.title).toBe('Mine');
  });

  it('needs X-Requested-With', async () => {
    const res = await api.request('POST', '/collections', { cookie: editor, body: { title: 'X' }, csrf: false });
    expect(res.status).toBe(403);
  });

  it('shows the editor flag in /me', async () => {
    expect((await api.request('GET', '/me', { cookie: editor })).body.isEditor).toBe(true);
    expect((await api.request('GET', '/me', { cookie: alice })).body.isEditor).toBe(false);
  });
});

describe('reading', () => {
  it('hides unpublished collections from everyone but administrators and editors', async () => {
    await create({ title: 'Public one', published: true });
    await create({ title: 'Draft one', published: false });
    const anon = await api.request('GET', '/collections');
    expect(anon.body.result.map(c => c.title)).toEqual([ 'Public one' ]);
    expect((await api.request('GET', '/collections', { cookie: alice })).body.count).toBe(1);
    expect((await api.request('GET', '/collections/draft-one')).status).toBe(404);
    expect((await api.request('GET', '/collections/draft-one', { cookie: alice })).status).toBe(404);
    expect((await api.request('GET', '/collections/draft-one', { cookie: editor })).body.result.published).toBe(false);
    expect((await api.request('GET', '/collections', { cookie: admin })).body.count).toBe(2);
  });

  it('lists a summary, the author and a patch count, newest first', async () => {
    await create({ title: 'Older', narrative: '# Heading\n\nSome **bold** words.', published: true });
    await new Promise(resolve => setTimeout(resolve, 5));
    await create({ title: 'Newer', narrative: '{{patch: A}}\n{{patch: B}}', published: true });
    const { result } = (await api.request('GET', '/collections')).body;
    expect(result.map(c => c.slug)).toEqual([ 'newer', 'older' ]);
    expect(result[1]).toMatchObject({ summary: 'Some bold words.', patchCount: 0, author: { wordpressId: 5, name: 'Ed Itor' } });
    expect(result[0].patchCount).toBe(2);
    expect(result[0].narrative).toBeUndefined();
  });

  it('answers a collection with cards for the published patches it embeds, by seoName or name', async () => {
    await api.collection.insert(patchFixture({ name: 'Big Delay', seoName: 'Big_Delay', author: { wordpressId: 5 } }));
    await api.collection.insert(patchFixture({ name: 'Fuzz', seoName: 'Fuzz' }));
    await api.collection.insert(patchFixture({ name: 'Secret', seoName: 'Secret', published: false }));
    await create({ title: 'Mix', published: true, narrative: '{{patch: Big_Delay}}\n\n{{patch: Fuzz}}\n\n{{patch: Secret}}\n\n{{patch: Missing}}' });
    const { result } = (await api.request('GET', '/collections/mix')).body;
    expect(result.patches).toEqual([ 'Big_Delay', 'Fuzz', 'Secret', 'Missing' ]);
    expect(result.patchCards.map(p => p.seoName)).toEqual([ 'Big_Delay', 'Fuzz' ]);
    expect(result.patchCards[0].author.name).toBe('Ed Itor');
  });
});

describe('validation', () => {
  it('needs a title, and a valid slug, cover and published flag', async () => {
    expect((await create({})).body).toMatchObject({ status: 400, field: 'title' });
    expect((await create({ title: 'x'.repeat(121) })).body.field).toBe('title');
    expect((await create({ title: 'T', slug: 'Bad Slug' })).body.field).toBe('slug');
    expect((await create({ title: 'T', slug: 'media' })).body.field).toBe('slug');
    expect((await create({ title: 'T', cover: 'http://evil.example/x.png' })).body.field).toBe('cover');
    expect((await create({ title: 'T', published: 'yes' })).body.field).toBe('published');
    expect((await create({ title: 'T', narrative: 5 })).body.field).toBe('narrative');
    expect((await create({ title: 'T', narrative: 'x'.repeat(50001) })).body.field).toBe('narrative');
  });

  it('makes the slug from the title and refuses a taken one', async () => {
    expect((await create({ title: 'Ambient & Drone: Part 1!' })).body.result.slug).toBe('ambient-drone-part-1');
    const again = await create({ title: 'Ambient & Drone: Part 1!' });
    expect(again.status).toBe(400);
    expect(again.body.field).toBe('slug');
  });

  it('answers 404 for an unknown collection', async () => {
    expect((await api.request('GET', '/collections/nope')).status).toBe(404);
    expect((await api.request('PUT', '/collections/nope', { cookie: editor, body: { title: 'T' } })).status).toBe(404);
    expect((await api.request('DELETE', '/collections/nope', { cookie: editor })).status).toBe(404);
  });

  it('keeps the slug and the author on update', async () => {
    await create({ title: 'Keep' });
    const res = await api.request('PUT', '/collections/keep', { cookie: admin, body: { title: 'Renamed', slug: 'other' } });
    expect(res.body.result).toMatchObject({ slug: 'keep', title: 'Renamed', author: { wordpressId: 5 } });
  });
});

describe('raw HTML', () => {
  it('is stripped from the narrative, except in code', async () => {
    const narrative = [
      'Hi <b>there</b> <script>alert(1)</script>done <!-- hidden --> `<i>code</i>` and <https://example.com/x>',
      '<img src=x onerror=alert(1)>',
      '```html',
      '<div>kept</div>',
      '```',
      '<iframe src="https://evil.example"></iframe>after',
    ].join('\n');
    const made = (await create({ title: 'Html', narrative, published: true })).body.result;
    expect(made.narrative).not.toMatch(/<(b|script|img|iframe)|alert|hidden|evil/);
    expect(made.narrative).toContain('Hi there');
    expect(made.narrative).toContain('`<i>code</i>`');
    expect(made.narrative).toContain('<https://example.com/x>');
    expect(made.narrative).toContain('<div>kept</div>');
    expect(made.narrative).toContain('after');
  });
});

describe('video embeds', () => {
  it('accepts YouTube and Vimeo https addresses only', async () => {
    const ok = [ 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://vimeo.com/123456', 'https://player.vimeo.com/video/123456' ];
    for (const url of ok) {
      expect((await create({ title: 'V' + url.length + Math.random(), narrative: `{{video: ${url}}}` })).status).toBe(200);
    }
    const bad = [ 'http://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      'javascript:alert(1)', 'https://www.youtube.com/watch?v=short', 'https://vimeo.com/abc', 'https://user:pw@vimeo.com/123' ];
    for (const url of bad) {
      const res = await create({ title: 'B', narrative: `{{video: ${url}}}` });
      expect(res.status, url).toBe(400);
      expect(res.body.field).toBe('narrative');
    }
  });

  it('does not check embeds inside code fences', async () => {
    expect((await create({ title: 'Code', narrative: '```\n{{video: https://evil.example/x}}\n```' })).status).toBe(200);
  });
});

describe('media uploads', () => {
  it('stores images and audio under made-up names and serves them with the type found from their bytes', async () => {
    const { status, body } = await upload([ { name: 'cover.png', content: PNG }, { name: 'tune.mp3', content: MP3 } ], editor);
    expect(status).toBe(200);
    expect(body.files[0]).toMatchObject({ kind: 'image', type: 'image/png', err: false });
    expect(body.files[0].path).toMatch(/^\/api\/collections\/media\/[a-f0-9]{16}\.png$/);
    expect(body.files[1]).toMatchObject({ kind: 'audio', type: 'audio/mpeg' });
    const name = path.basename(body.files[0].path);
    expect(fs.existsSync(path.join(api.uploadsDir, 'collection-media', name))).toBe(true);
    const served = await api.request('GET', `/collections/media/${name}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    // the stored image can be a cover, the audio can be embedded
    const made = await create({ title: 'Media test', cover: body.files[0].path, narrative: `{{audio: ${body.files[1].path}}}` });
    expect(made.status).toBe(200);
    expect(made.body.result.cover).toBe(body.files[0].path);
  });

  it('refuses types by content, not by name, and too large files', async () => {
    const { body } = await upload([
      { name: 'x.png', content: '<html><script>alert(1)</script></html>' },
      { name: 'x.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
      { name: 'big.png', content: Buffer.concat([ PNG, Buffer.alloc(1200) ]) },
    ], admin);
    expect(body.files.map(f => f.err)).toEqual([ true, true, true ]);
    expect(body.files[2].msg).toBe('File is too large.');
    expect(fs.existsSync(path.join(api.uploadsDir, 'collection-media'))).toBe(false);
  });

  it('is not an audio cover, and audio embeds must be uploaded files', async () => {
    expect((await create({ title: 'C', cover: '/api/collections/media/0123456789abcdef.mp3' })).body.field).toBe('cover');
    expect((await create({ title: 'A', narrative: '{{audio: https://example.com/a.mp3}}' })).body.field).toBe('narrative');
  });

  it('answers 400 without files and 404 for other names', async () => {
    expect((await upload([], editor)).status).toBe(400);
    expect((await api.request('GET', '/collections/media/..%2Fx.png')).status).toBe(404);
    expect((await api.request('GET', '/collections/media/0123456789abcdef.png')).status).toBe(404);
  });
});

describe('media cleanup', () => {
  const stored = name => fs.existsSync(path.join(api.uploadsDir, 'collection-media', name));
  // uploads one PNG and one MP3, each under its own made-up name
  const files = async () => {
    const { body } = await upload([ { name: 'a.png', content: PNG }, { name: 'b.mp3', content: MP3 } ], editor);
    return body.files.map(file => ({ path: file.path, name: path.basename(file.path) }));
  };

  it('deletes the files only a deleted collection referred to', async () => {
    const [ image, audio ] = await files();
    const made = await create({ title: 'Sole', cover: image.path, narrative: `{{audio: ${audio.path}}}` });
    expect((await api.request('DELETE', `/collections/${made.body.result.slug}`, { cookie: editor })).status).toBe(200);
    expect(stored(image.name)).toBe(false);
    expect(stored(audio.name)).toBe(false);
  });

  it('keeps a file another collection (even a draft) still refers to', async () => {
    const [ image, audio ] = await files();
    const first = await create({ title: 'First', cover: image.path, narrative: `{{audio: ${audio.path}}}`, published: true });
    await create({ title: 'Second', narrative: `![x](${image.path})`, published: false });
    await api.request('DELETE', `/collections/${first.body.result.slug}`, { cookie: editor });
    expect(stored(image.name)).toBe(true);
    expect(stored(audio.name)).toBe(false);
  });

  it('deletes a file an edit stops referring to, and keeps one still used or shared', async () => {
    const [ image, audio ] = await files();
    const made = await create({ title: 'Edited', cover: image.path, narrative: `{{audio: ${audio.path}}}` });
    const { slug } = made.body.result;
    await create({ title: 'Other', cover: image.path });
    const put = body => api.request('PUT', `/collections/${slug}`, { cookie: editor, body });
    // the cover goes, but the other collection still uses it; the audio is still embedded
    expect((await put({ title: 'Edited', narrative: `{{audio: ${audio.path}}}` })).status).toBe(200);
    expect(stored(image.name)).toBe(true);
    expect(stored(audio.name)).toBe(true);
    // the audio goes and nobody else uses it
    expect((await put({ title: 'Edited', narrative: 'Nothing' })).status).toBe(200);
    expect(stored(audio.name)).toBe(false);
    expect(stored(image.name)).toBe(true);
  });

  it('lists unreferenced files for administrators only', async () => {
    const [ image, audio ] = await files();
    await create({ title: 'Uses one', cover: image.path });
    const listed = await api.request('GET', '/collections/media', { cookie: admin });
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({ success: true, count: 1, result: [ audio.name ] });
    expect((await api.request('GET', '/collections/media', { cookie: editor })).status).toBe(401);
    expect((await api.request('GET', '/collections/media')).status).toBe(401);
    expect(stored(audio.name)).toBe(true);
  });
});
