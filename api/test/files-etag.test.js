// Per-file conditional save: strong sha256 ETags on GET /patch/:id/files/:name, and PUT /patch/:id/files/:name
// with If-Match (replace) or If-None-Match: * (create, which also appends the file to the patch's `github`).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);

let api;
let alice; // user 7, owns the patch
let bob; // user 8
let admin; // user 1
let id; // alice's patch, with Main.pd listed in `github` and on disk

const tag = content => `"${createHash('sha256').update(content).digest('hex')}"`;
const put = (name, content, { headers = {}, ...opts } = {}) =>
  api.request('PUT', `/patch/${id}/files/${name}`, { body: content, raw: true, headers: { 'Content-Type': 'text/plain', ...headers }, cookie: alice, ...opts });
const get = (name, opts = {}) => api.request('GET', `/patch/${id}/files/${name}`, opts);
const onDisk = name => {
  const file = path.join(api.uploadsDir, id, name);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
const github = async () => (await api.collection.findOne({ _id: id })).github;
const url = name => `/api/patch/${id}/files/${name}`;

const MAIN = '#N canvas 0 0 450 300 12;\n#X obj 10 10 osc~ 440;\n';

beforeAll(async () => {
  api = await startApi({ env: { UPLOAD_MAX_FILES: '3' } });
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  await api.collection.remove({});
  id = (await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Mine', compilationType: 'pdlang' } } })).body._id;
  fs.mkdirSync(path.join(api.uploadsDir, id), { recursive: true });
  fs.writeFileSync(path.join(api.uploadsDir, id, 'Main.pd'), MAIN);
  await api.collection.update({ _id: id }, { $set: { github: [ url('Main.pd') ] } });
});

describe('GET /patch/:id/files/:name', () => {
  it('sends a strong ETag, the sha256 of the bytes', async () => {
    const { status, headers, body } = await get('Main.pd');
    expect(status).toBe(200);
    expect(body).toBe(MAIN);
    expect(headers.get('etag')).toBe(tag(MAIN));
    expect(headers.get('etag')).toMatch(/^"[0-9a-f]{64}"$/);
    expect(headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('answers 304 to a matching If-None-Match (weak comparison), and the file to any other', async () => {
    for (const value of [ tag(MAIN), `W/${tag(MAIN)}`, `"x", ${tag(MAIN)}`, '*' ]) {
      const { status, headers, body } = await get('Main.pd', { headers: { 'If-None-Match': value } });
      expect(status, value).toBe(304);
      expect(headers.get('etag')).toBe(tag(MAIN));
      expect(body).toBe('');
    }
    const other = await get('Main.pd', { headers: { 'If-None-Match': tag('old') } });
    expect(other.status).toBe(200);
    expect(other.body).toBe(MAIN);
  });

  it('changes the tag when the file changes', async () => {
    fs.writeFileSync(path.join(api.uploadsDir, id, 'Main.pd'), 'changed');
    expect((await get('Main.pd')).headers.get('etag')).toBe(tag('changed'));
  });
});

describe('PUT /patch/:id/files/:name', () => {
  it('replaces a file with If-Match of its current tag: 200 and the new ETag', async () => {
    const { status, headers, body } = await put('Main.pd', 'new', { headers: { 'If-Match': tag(MAIN) } });
    expect(status).toBe(200);
    expect(headers.get('etag')).toBe(tag('new'));
    expect(body).toEqual({ success: true, name: 'Main.pd', path: url('Main.pd'), etag: tag('new') });
    expect(onDisk('Main.pd')).toBe('new');
    expect((await get('Main.pd')).headers.get('etag')).toBe(tag('new'));
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('answers 412 with the current ETag when the tag is stale, and keeps the file', async () => {
    await put('Main.pd', 'first', { headers: { 'If-Match': tag(MAIN) } });
    const { status, headers, body } = await put('Main.pd', 'second', { headers: { 'If-Match': tag(MAIN) } });
    expect(status).toBe(412);
    expect(headers.get('etag')).toBe(tag('first'));
    expect(body).toEqual({ success: false, status: 412, message: 'Precondition failed.', etag: tag('first') });
    expect(onDisk('Main.pd')).toBe('first');
  });

  it('matches the weak form of the current tag (a compressing proxy weakens it), not a weak other tag; If-Match: * replaces any existing file', async () => {
    expect((await put('Main.pd', 'w', { headers: { 'If-Match': `W/${tag('other')}` } })).status).toBe(412);
    expect(onDisk('Main.pd')).toBe(MAIN);
    expect((await put('Main.pd', 'w', { headers: { 'If-Match': `W/${tag(MAIN)}` } })).status).toBe(200);
    expect(onDisk('Main.pd')).toBe('w');
    expect((await put('Main.pd', 'any', { headers: { 'If-Match': '*' } })).status).toBe(200);
    expect(onDisk('Main.pd')).toBe('any');
  });

  it('answers 412 without an ETag to If-Match on a file that does not exist, and creates nothing', async () => {
    const { status, headers } = await put('Other.pd', 'x', { headers: { 'If-Match': '*' } });
    expect(status).toBe(412);
    expect(headers.get('etag')).toBeNull();
    expect(onDisk('Other.pd')).toBeNull();
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('answers 428 without a precondition, and writes nothing', async () => {
    const { status, body } = await put('Main.pd', 'blind');
    expect(status).toBe(428);
    expect(body.message).toMatch(/If-Match/);
    expect(onDisk('Main.pd')).toBe(MAIN);
    expect((await put('New.pd', 'blind')).status).toBe(428);
    expect(onDisk('New.pd')).toBeNull();
  });

  it('sends an ETag only with a file\'s tag: never on other error answers', async () => {
    const answers = [
      await put('Main.pd', 'blind'),
      await put('Main.pd', 'x', { headers: { 'If-Match': tag(MAIN) }, cookie: bob }),
      await put('notes.txt', 'x', { headers: { 'If-None-Match': '*' } }),
      await get('nope.pd'),
    ];
    expect(answers.map(a => a.status)).toEqual([ 428, 401, 400, 404 ]);
    answers.forEach(a => {
      expect(a.headers.get('etag')).toBeNull();
      expect(a.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(a.body.success).toBe(false);
    });
  });

  it('creates a file with If-None-Match: *: 201, ETag, Location, and appends it to github once', async () => {
    const { status, headers, body } = await put('voice.pd', 'voice', { headers: { 'If-None-Match': '*' } });
    expect(status).toBe(201);
    expect(headers.get('etag')).toBe(tag('voice'));
    expect(headers.get('location')).toBe(url('voice.pd'));
    expect(body).toEqual({ success: true, name: 'voice.pd', path: url('voice.pd'), etag: tag('voice') });
    expect(onDisk('voice.pd')).toBe('voice');
    expect(await github()).toEqual([ url('Main.pd'), url('voice.pd') ]);
    // The main file stays first; the file is listed once, also after a replace.
    await put('voice.pd', 'voice 2', { headers: { 'If-Match': tag('voice') } });
    expect(await github()).toEqual([ url('Main.pd'), url('voice.pd') ]);
  });

  it('answers 412 with the current ETag to If-None-Match: * on an existing file', async () => {
    const { status, headers } = await put('Main.pd', 'x', { headers: { 'If-None-Match': '*' } });
    expect(status).toBe(412);
    expect(headers.get('etag')).toBe(tag(MAIN));
    expect(onDisk('Main.pd')).toBe(MAIN);
  });

  it('takes only * in If-None-Match', async () => {
    const { status, body } = await put('New.pd', 'x', { headers: { 'If-None-Match': tag('x') } });
    expect(status).toBe(400);
    expect(body.message).toBe('If-None-Match must be *.');
    expect(onDisk('New.pd')).toBeNull();
  });

  it('creates a file that is listed in github but missing on disk, without listing it twice', async () => {
    fs.rmSync(path.join(api.uploadsDir, id, 'Main.pd'));
    expect((await put('Main.pd', 'back', { headers: { 'If-None-Match': '*' } })).status).toBe(201);
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('bounds github by UPLOAD_MAX_FILES: a create past it is 400 and leaves no file behind', async () => {
    expect((await put('b.pd', 'b', { headers: { 'If-None-Match': '*' } })).status).toBe(201);
    expect((await put('c.pd', 'c', { headers: { 'If-None-Match': '*' } })).status).toBe(201);
    const { status, body } = await put('d.pd', 'd', { headers: { 'If-None-Match': '*' } });
    expect(status).toBe(400);
    expect(body.message).toBe('At most 3 files per patch.');
    expect(onDisk('d.pd')).toBeNull();
    expect(await github()).toEqual([ url('Main.pd'), url('b.pd'), url('c.pd') ]);
    // A replace in a full list still works.
    expect((await put('c.pd', 'c2', { headers: { 'If-Match': tag('c') } })).status).toBe(200);
  });

  it('removes the new file again when github cannot be updated', async () => {
    const PatchModel = require('../models/patch');
    const original = PatchModel.prototype.addFile;
    PatchModel.prototype.addFile = () => Promise.reject(new Error('database down'));
    try {
      const { status } = await put('e.pd', 'e', { headers: { 'If-None-Match': '*' } });
      expect(status).toBe(500);
    } finally {
      PatchModel.prototype.addFile = original;
    }
    expect(onDisk('e.pd')).toBeNull();
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('takes the body as bytes whatever the content type, up to the upload size limit', async () => {
    const json = '{"not": "parsed"}';
    expect((await put('Main.pd', json, { headers: { 'If-Match': tag(MAIN), 'Content-Type': 'application/json' } })).status).toBe(200);
    expect(onDisk('Main.pd')).toBe(json);
    const big = 'x'.repeat(256001);
    const tooBig = await put('Main.pd', big, { headers: { 'If-Match': tag(json) } });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.message).toBe('File is too large.');
    expect(onDisk('Main.pd')).toBe(json);
    const empty = await put('Empty.pd', '', { headers: { 'If-None-Match': '*' } });
    expect(empty.status).toBe(201);
    expect(empty.headers.get('etag')).toBe(tag(''));
  });

  it('applies the upload checks to the name and the content', async () => {
    const create = { headers: { 'If-None-Match': '*' } };
    expect((await put('notes.txt', 'x', create)).body.message).toBe('File extension not valid.');
    expect((await put('x.php', 'x', create)).body.message).toBe('File type not allowed.');
    expect((await put('x.cpp', '<?php echo 1;', create)).body.message).toBe('File type not allowed.');
    for (const name of [ '.hidden.pd', '..%2Fescape.pd', 'a%2Fb.pd' ]) {
      const { status } = await put(name, 'x', create);
      expect([ 400, 404 ], name).toContain(status);
    }
    expect(fs.readdirSync(path.join(api.uploadsDir, id))).toEqual([ 'Main.pd' ]);
    expect(fs.existsSync(path.join(api.uploadsDir, 'escape.pd'))).toBe(false);
  });

  it('is for the owner or an admin only, and needs X-Requested-With', async () => {
    expect((await put('Main.pd', 'x', { headers: { 'If-Match': tag(MAIN) }, cookie: undefined })).status).toBe(401);
    const other = await put('Main.pd', 'x', { headers: { 'If-Match': tag(MAIN) }, cookie: bob });
    expect(other.status).toBe(401);
    expect(other.body.message).toBe('You are not authorized to edit this patch.');
    const csrf = await put('Main.pd', 'x', { headers: { 'If-Match': tag(MAIN) }, csrf: false });
    expect(csrf.status).toBe(403);
    expect(onDisk('Main.pd')).toBe(MAIN);
    expect((await put('Main.pd', 'by admin', { headers: { 'If-Match': tag(MAIN) }, cookie: admin })).status).toBe(200);
  });

  it('answers 404 for an unknown patch and 400 for a malformed id', async () => {
    const missing = await api.request('PUT', '/patch/ffffffffffffffffffffffff/files/x.pd', { body: 'x', raw: true, headers: { 'If-None-Match': '*' }, cookie: alice });
    expect(missing.status).toBe(404);
    expect(fs.existsSync(path.join(api.uploadsDir, 'ffffffffffffffffffffffff'))).toBe(false);
    const bad = await api.request('PUT', '/patch/abc/files/x.pd', { body: 'x', raw: true, headers: { 'If-None-Match': '*' }, cookie: alice });
    expect(bad.status).toBe(400);
  });

  it('lets one of two concurrent saves with the same tag win; the other gets 412', async () => {
    const answers = await Promise.all([ 'one', 'two', 'three' ].map(content => put('Main.pd', content, { headers: { 'If-Match': tag(MAIN) } })));
    const statuses = answers.map(a => a.status).sort();
    expect(statuses).toEqual([ 200, 412, 412 ]);
    const winner = answers.find(a => a.status === 200);
    expect(answers.filter(a => a.status === 412).every(a => a.headers.get('etag') === winner.headers.get('etag'))).toBe(true);
    expect(tag(onDisk('Main.pd'))).toBe(winner.headers.get('etag'));
    // Concurrent creates of one name: one 201.
    const creates = await Promise.all([ 'a', 'b' ].map(content => put('Race.pd', content, { headers: { 'If-None-Match': '*' } })));
    expect(creates.map(a => a.status).sort()).toEqual([ 201, 412 ]);
    expect(await github()).toEqual([ url('Main.pd'), url('Race.pd') ]);
    // No temporary files left.
    expect(fs.readdirSync(path.join(api.uploadsDir, id)).sort()).toEqual([ 'Main.pd', 'Race.pd' ]);
  });
});
