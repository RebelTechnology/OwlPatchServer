// The preview audio of a patch (DEL15, "Record a clip"): the owner or an admin keeps a recording, others cannot.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

let api;
let alice; // user 7, owns the patch
let bob; // user 8
let admin; // user 1
let patchId;

const WEBM = Buffer.concat([ Buffer.from([ 0x1a, 0x45, 0xdf, 0xa3 ]), Buffer.alloc(200, 3) ]);
const OGG = Buffer.concat([ Buffer.from('OggS'), Buffer.alloc(200, 4) ]);
const WAV = Buffer.concat([ Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(100) ]);
const form = (content, name = 'clip.webm', field = 'audio') => {
  const data = new FormData();
  data.append(field, new Blob([ content ]), name);
  return data;
};
const post = (content, cookie, id = patchId, name) => api.request('POST', `/patch/${id}/preview-audio`, { form: form(content, name), cookie });
const dir = () => path.join(api.uploadsDir, 'patch-previews');
const files = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()) : []);
const stored = () => api.collection.findOne({ _id: patchId });

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  await api.collection.remove({});
  const doc = await api.collection.insert(patchFixture({ name: 'Echo', seoName: 'Echo', author: { wordpressId: 7 } }));
  patchId = String(doc._id);
});

describe('POST /patch/:id/preview-audio', () => {
  it('keeps the owner\'s recording, serves it, and shows its URL on the patch', async () => {
    const { status, body } = await post(WEBM, alice);
    expect(status).toBe(200);
    expect(body.previewAudioUrl).toMatch(new RegExp(`^/api/patch/${patchId}/preview-audio\\?v=[a-f0-9]{16}$`));
    expect(files()).toHaveLength(1);
    expect(files()[0]).toMatch(new RegExp(`^${patchId}-[a-f0-9]{16}\\.webm$`));
    const served = await api.request('GET', `/patch/${patchId}/preview-audio`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('audio/webm');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    const patch = (await api.request('GET', `/patch/${patchId}`)).body.result;
    expect(patch.previewAudioUrl).toBe(body.previewAudioUrl);
    expect(patch.previewAudio).toBeUndefined();
  });

  it('lets an admin keep one on another author\'s patch', async () => {
    expect((await post(OGG, admin)).status).toBe(200);
    expect((await api.request('GET', `/patch/${patchId}/preview-audio`)).headers.get('content-type')).toBe('audio/ogg');
  });

  it('refuses another user and an anonymous caller, and stores nothing', async () => {
    expect((await post(WEBM, bob)).status).toBe(401);
    expect((await post(WEBM, undefined)).status).toBe(401);
    expect(files()).toEqual([]);
    expect((await stored()).previewAudio).toBeUndefined();
    expect((await api.request('GET', `/patch/${patchId}/preview-audio`)).status).toBe(404);
  });

  it('finds the type from the bytes, not the name', async () => {
    expect((await post(WAV, alice, patchId, 'clip.html')).status).toBe(200);
    expect(files()[0]).toMatch(/\.wav$/);
    expect((await api.request('GET', `/patch/${patchId}/preview-audio`)).headers.get('content-type')).toBe('audio/wav');
  });

  it('refuses a file that is not audio of an accepted type, and an empty or missing one', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const png = Buffer.concat([ Buffer.from([ 0x89, 0x50, 0x4e, 0x47 ]), Buffer.alloc(40) ]);
    for (const content of [ html, png ]) {
      const { status, body } = await post(content, alice, patchId, 'clip.webm');
      expect([ status, body.field ]).toEqual([ 400, 'audio' ]);
    }
    expect((await post(Buffer.alloc(0), alice)).status).toBe(400);
    const wrongField = await api.request('POST', `/patch/${patchId}/preview-audio`, { form: form(WEBM, 'clip.webm', 'file'), cookie: alice });
    expect(wrongField.status).toBe(400);
    expect(files()).toEqual([]);
  });

  it('refuses a recording over the size limit and accepts one at it', async () => {
    const max = 4000000;
    const big = await post(Buffer.concat([ WEBM, Buffer.alloc(max) ]), alice);
    expect([ big.status, big.body.field ]).toEqual([ 400, 'audio' ]);
    expect(files()).toEqual([]);
    const exact = await post(Buffer.concat([ WEBM, Buffer.alloc(max - WEBM.length) ]), alice);
    expect(exact.status).toBe(200);
  });

  it('replaces the recording kept before and deletes its file', async () => {
    await post(WEBM, alice);
    const first = files()[0];
    await post(OGG, alice);
    expect(files()).toHaveLength(1);
    expect(files()[0]).not.toBe(first);
    expect(files()[0]).toMatch(/\.ogg$/);
    expect((await stored()).previewAudio.name).toBe(files()[0]);
  });

  it('answers 404 for a patch that is not there and 400 for a bad id', async () => {
    expect((await post(WEBM, alice, '0123456789abcdef01234567')).status).toBe(404);
    expect((await post(WEBM, alice, 'nope')).status).toBe(400);
  });

  it('is kept through an edit of the patch, and a client cannot set it', async () => {
    await post(WEBM, alice);
    const current = (await api.request('GET', `/patch/${patchId}`, { cookie: alice })).body.result;
    const edit = { ...current, description: 'Changed', previewAudio: { name: 'x', type: 'text/html', version: 'y' } };
    const put = await api.request('PUT', `/patch/${patchId}`, { cookie: alice, body: { patch: edit } });
    expect(put.status).toBe(200);
    expect((await stored()).previewAudio.name).toBe(files()[0]);
    expect(put.body.patch.previewAudioUrl).toMatch(/preview-audio\?v=/);
    const created = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'New', previewAudio: { name: 'x', type: 'a', version: 'b' } } } });
    expect((await api.collection.findOne({ _id: created.body._id })).previewAudio).toBeUndefined();
  });
});

describe('DELETE /patch/:id/preview-audio', () => {
  it('removes it for the owner and an admin, not for others', async () => {
    await post(WEBM, alice);
    expect((await api.request('DELETE', `/patch/${patchId}/preview-audio`, { cookie: bob })).status).toBe(401);
    expect((await api.request('DELETE', `/patch/${patchId}/preview-audio`)).status).toBe(401);
    expect(files()).toHaveLength(1);
    expect((await api.request('DELETE', `/patch/${patchId}/preview-audio`, { cookie: alice })).status).toBe(200);
    expect(files()).toEqual([]);
    expect((await api.request('GET', `/patch/${patchId}`)).body.result.previewAudioUrl).toBeUndefined();
    await post(WEBM, alice);
    expect((await api.request('DELETE', `/patch/${patchId}/preview-audio`, { cookie: admin })).status).toBe(200);
  });

  it('is removed with the patch', async () => {
    await post(WEBM, alice);
    expect((await api.request('DELETE', `/patch/${patchId}`, { cookie: alice })).status).toBe(200);
    expect(files()).toEqual([]);
  });
});
