// Source files in the API: uploads (POST /patch/:id/files, POST /uploads), downloads
// (GET /patch/:id/files/:name), limits, name sanitising, tmp files moving to a new patch, deleting.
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
let id; // alice's patch
let patchFiles;

const form = (files, fields = {}) => {
  const data = new FormData();
  Object.entries(fields).forEach(([ key, value ]) => data.append(key, value));
  files.forEach(({ name, content = '// code', field = 'files' }) => data.append(field, new Blob([ content ]), name));
  return data;
};
const upload = (patchId, files, opts = {}) => api.request('POST', `/patch/${patchId}/files`, { form: form(files), ...opts });
const uploadNew = (files, fields, opts = {}) => api.request('POST', '/uploads', { form: form(files, fields), ...opts });
const names = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const tree = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);

beforeAll(async () => {
  api = await startApi();
  patchFiles = require('../lib/patch-files');
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  admin = api.addUser('root', { id: 1, admin: true });
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  await api.collection.remove({});
  id = (await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Mine' } } })).body._id;
});

describe('POST /patch/:id/files', () => {
  it('stores the files and answers one entry per file, with the URL path of each', async () => {
    const { status, body } = await upload(id, [ { name: 'Gain.hpp', content: '// gain' }, { name: 'Gain.cpp', content: 'int x;' } ], { cookie: alice });
    expect(status).toBe(200);
    expect(body).toEqual({
      files: [
        { name: 'Gain.hpp', path: `/api/patch/${id}/files/Gain.hpp`, err: false, msg: 'File uploaded successfully.' },
        { name: 'Gain.cpp', path: `/api/patch/${id}/files/Gain.cpp`, err: false, msg: 'File uploaded successfully.' },
      ],
    });
    expect(fs.readFileSync(path.join(api.uploadsDir, id, 'Gain.hpp'), 'utf8')).toBe('// gain');
    expect(names(path.join(api.uploadsDir, id))).toEqual([ 'Gain.cpp', 'Gain.hpp' ]);
  });

  it('replaces a file of the same name', async () => {
    await upload(id, [ { name: 'a.cpp', content: 'one' } ], { cookie: alice });
    await upload(id, [ { name: 'a.cpp', content: 'two' } ], { cookie: alice });
    expect(fs.readFileSync(path.join(api.uploadsDir, id, 'a.cpp'), 'utf8')).toBe('two');
  });

  it('is for the owner or an administrator', async () => {
    expect((await upload(id, [ { name: 'a.cpp' } ], { cookie: admin })).status).toBe(200);
    const stranger = await upload(id, [ { name: 'b.cpp' } ], { cookie: bob });
    expect(stranger.status).toBe(401);
    expect(stranger.body.message).toBe('You are not authorized to edit this patch.');
    const anonymous = await upload(id, [ { name: 'c.cpp' } ]);
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.message).toBe('Access denied (1).');
    expect(names(path.join(api.uploadsDir, id))).toEqual([ 'a.cpp' ]);
  });

  it('answers 400 for a malformed id, 404 for an unknown patch, 400 without files or without multipart', async () => {
    expect((await upload('abc', [ { name: 'a.cpp' } ], { cookie: alice })).body.message).toBe('Invalid patch ID.');
    const unknown = await upload('ffffffffffffffffffffffff', [ { name: 'a.cpp' } ], { cookie: alice });
    expect(unknown.status).toBe(404);
    const none = await upload(id, [], { cookie: alice });
    expect(none.status).toBe(400);
    expect(none.body.message).toBe('No files uploaded.');
    const other = await upload(id, [ { name: 'a.cpp', field: 'attachment' } ], { cookie: alice });
    expect(other.status).toBe(400);
    const json = await api.request('POST', `/patch/${id}/files`, { cookie: alice, body: { files: [] } });
    expect(json.status).toBe(400);
    expect(json.body.message).toBe('Expected a multipart/form-data request.');
  });

  describe('limits', () => {
    it('accepts a file of exactly 256000 bytes and refuses one byte more, reporting each file on its own', async () => {
      const { status, body } = await upload(id, [
        { name: 'ok.cpp', content: 'x'.repeat(256000) },
        { name: 'big.cpp', content: 'x'.repeat(256001) },
        { name: 'small.cpp', content: 'y' },
      ], { cookie: alice });
      expect(status).toBe(200);
      expect(body.files.map(f => [ f.name, f.err, f.msg ])).toEqual([
        [ 'ok.cpp', false, 'File uploaded successfully.' ],
        [ 'big.cpp', true, 'File is too large.' ],
        [ 'small.cpp', false, 'File uploaded successfully.' ],
      ]);
      expect(body.files[1].path).toBeUndefined();
      expect(names(path.join(api.uploadsDir, id))).toEqual([ 'ok.cpp', 'small.cpp' ]);
      expect(fs.statSync(path.join(api.uploadsDir, id, 'ok.cpp')).size).toBe(256000);
    });

    it('accepts the 14 extensions, in any case', async () => {
      const extensions = [ 'c', 'h', 'cc', 'cpp', 'hpp', 's', 'pd', 'dsp', 'maxproj', 'maxpat', 'gendsp', 'genexpr', 'soul', 'soulpatch' ];
      const files = extensions.map(ext => ({ name: `f.${ext}` })).concat({ name: 'UPPER.CPP' }, { name: 'Mixed.HpP' });
      const { body } = await upload(id, files, { cookie: alice });
      expect(body.files.filter(f => f.err)).toEqual([]);
      expect(body.files).toHaveLength(16);
      expect(patchFiles.ALLOWED_EXTENSIONS).toEqual(extensions);
    });

    it('refuses other extensions, and files without one', async () => {
      const { body } = await upload(id, [ { name: 'a.exe' }, { name: 'b.txt' }, { name: 'noext' }, { name: 'c.cpp.sh' }, { name: 'd.cpp.' } ], { cookie: alice });
      expect(body.files.map(f => [ f.err, f.msg ])).toEqual(Array(5).fill([ true, 'File extension not valid.' ]));
      expect(names(path.join(api.uploadsDir, id))).toEqual([]);
    });

    it('refuses .php files, whatever the case, and PHP code behind an allowed extension', async () => {
      const { body } = await upload(id, [
        { name: 'shell.php' }, { name: 'shell.PHP' }, { name: 'shell.php5' }, { name: 'shell.phtml' },
        { name: 'sneaky.cpp', content: '<?php system($_GET[0]); ?>' },
      ], { cookie: alice });
      expect(body.files.map(f => [ f.err, f.msg ])).toEqual(Array(5).fill([ true, 'File type not allowed.' ]));
      expect(names(path.join(api.uploadsDir, id))).toEqual([]);
    });

    it('allows at most 20 files in a request', async () => {
      const files = Array.from({ length: 21 }, (_, i) => ({ name: `f${i}.cpp` }));
      const { status, body } = await upload(id, files, { cookie: alice });
      expect(status).toBe(400);
      expect(body.message).toBe('At most 20 files per request.');
      expect(names(path.join(api.uploadsDir, id))).toEqual([]);
    });
  });

  describe('file names', () => {
    it('are reduced to [A-Za-z0-9._-] without any path component', async () => {
      const { body } = await upload(id, [
        { name: '../../../etc/cron.d/evil.cpp' },
        { name: '..\\..\\win\\evil2.cpp' },
        { name: 'my file (1).cpp' },
        { name: 'Ünï.hpp' },
        { name: '.hidden.cpp' },
        { name: '/abs/olute.c' },
      ], { cookie: alice });
      expect(body.files.map(f => f.name)).toEqual([ 'evil.cpp', 'evil2.cpp', 'my_file__1_.cpp', '_n_.hpp', '_hidden.cpp', 'olute.c' ]);
      expect(body.files.every(f => !f.err)).toBe(true);
      expect(tree(api.uploadsDir)).toEqual([ id, `${id}/_n_.hpp`, `${id}/_hidden.cpp`, `${id}/evil.cpp`, `${id}/evil2.cpp`, `${id}/my_file__1_.cpp`, `${id}/olute.c` ].sort());
    });

    it('refuses names with nothing usable left, and writes nothing outside the patch directory', async () => {
      const { body } = await upload(id, [ { name: '..' }, { name: '.' }, { name: '/' }, { name: '...' } ], { cookie: alice });
      expect(body.files.every(f => f.err)).toBe(true);
      expect(tree(api.uploadsDir).filter(entry => entry !== id)).toEqual([]);
      expect(fs.existsSync(path.join(api.uploadsDir, '..', 'evil.cpp'))).toBe(false);
    });

    it('sanitises names the same way as the unit', () => {
      expect(patchFiles.sanitizeName('a/b/c.cpp')).toBe('c.cpp');
      expect(patchFiles.sanitizeName('..')).toBeNull();
      expect(patchFiles.sanitizeName('')).toBeNull();
      expect(patchFiles.sanitizeName(undefined)).toBeNull();
      expect(patchFiles.sanitizeName('x'.repeat(300) + '.cpp')).toHaveLength(200);
    });
  });
});

describe('GET /patch/:id/files/:name', () => {
  beforeEach(async () => {
    await upload(id, [ { name: 'Gain.hpp', content: '<html><script>alert(1)</script></html>\n// ünï' } ], { cookie: alice });
  });

  it('serves the file as text, never as anything the browser would run, without needing a login', async () => {
    const { status, headers, body } = await api.request('GET', `/patch/${id}/files/Gain.hpp`);
    expect(status).toBe(200);
    expect(headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('content-disposition')).toBe('inline');
    expect(headers.get('content-security-policy')).toBe('sandbox');
    expect(body).toBe('<html><script>alert(1)</script></html>\n// ünï');
  });

  it('answers 404 for a file that is not there, 400 for a malformed id', async () => {
    expect((await api.request('GET', `/patch/${id}/files/nope.cpp`)).status).toBe(404);
    expect((await api.request('GET', `/patch/ffffffffffffffffffffffff/files/Gain.hpp`)).status).toBe(404);
    const bad = await api.request('GET', '/patch/abc/files/Gain.hpp');
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe('Invalid patch ID.');
  });

  it('does not follow a path out of the patch directory, nor serve hidden files', async () => {
    fs.writeFileSync(path.join(api.uploadsDir, 'secret.cpp'), 'secret');
    fs.writeFileSync(path.join(api.uploadsDir, id, '.hidden'), 'hidden');
    for (const name of [ '..%2Fsecret.cpp', '%2e%2e%2fsecret.cpp', '..%5Csecret.cpp', '.hidden', '%00', 'a%2Fb' ]) {
      const { status } = await api.request('GET', `/patch/${id}/files/${name}`);
      expect(status, name).toBe(404);
    }
    const sibling = await api.request('GET', `/patch/..%2F${id}/files/Gain.hpp`);
    expect([ 400, 404 ]).toContain(sibling.status);
  });
});

describe('deleting a patch', () => {
  it('deletes its files', async () => {
    await upload(id, [ { name: 'a.cpp' }, { name: 'b.cpp' } ], { cookie: alice });
    expect(names(path.join(api.uploadsDir, id))).toHaveLength(2);
    const other = (await api.request('POST', '/patches', { cookie: bob, body: { patch: { name: 'Other' } } })).body._id;
    await upload(other, [ { name: 'keep.cpp' } ], { cookie: bob });

    const refused = await api.request('DELETE', `/patch/${id}`, { cookie: bob });
    expect(refused.status).toBe(401);
    expect(names(path.join(api.uploadsDir, id))).toHaveLength(2); // not deleted: the delete was refused

    expect((await api.request('DELETE', `/patch/${id}`, { cookie: alice })).status).toBe(200);
    expect(fs.existsSync(path.join(api.uploadsDir, id))).toBe(false);
    expect(names(path.join(api.uploadsDir, other))).toEqual([ 'keep.cpp' ]);
  });

  it('works for a patch that never had files', async () => {
    expect((await api.request('DELETE', `/patch/${id}`, { cookie: alice })).status).toBe(200);
  });
});

describe('POST /uploads and fileUploadToken', () => {
  it('stores files for a patch that does not exist yet and answers a token and the files', async () => {
    const { status, body } = await uploadNew([ { name: 'New.hpp', content: '// new' } ], undefined, { cookie: alice });
    expect(status).toBe(200);
    expect(body.fileUploadToken).toMatch(/^[a-f0-9]{32}$/);
    expect(body.files).toHaveLength(1);
    expect(body.files[0]).toMatchObject({ name: 'New.hpp', err: false });
    expect(body.files[0].path).toMatch(/^\/api\/patch\/tmp-[a-f0-9]{32}\/files\/New\.hpp$/);
    const get = await api.request('GET', body.files[0].path.replace(/^\/api/, ''));
    expect(get.status).toBe(200);
    expect(get.body).toBe('// new');
  });

  it('needs a signed-in user', async () => {
    expect((await uploadNew([ { name: 'a.cpp' } ])).status).toBe(401);
    expect(tree(api.uploadsDir).filter(entry => entry !== id)).toEqual([]);
  });

  it('applies the same limits and name rules', async () => {
    const { body } = await uploadNew([ { name: 'x.php' }, { name: 'big.cpp', content: 'x'.repeat(256001) }, { name: '../ok.cpp' } ], undefined, { cookie: alice });
    expect(body.files.map(f => [ f.name, f.err ])).toEqual([ [ 'x.php', true ], [ 'big.cpp', true ], [ 'ok.cpp', false ] ]);
  });

  it('reuses a token the client keeps: more files go to the same directory', async () => {
    const first = await uploadNew([ { name: 'a.cpp' } ], { fileUploadToken: 'my-own-token-1' }, { cookie: alice });
    const second = await uploadNew([ { name: 'b.cpp' } ], { fileUploadToken: 'my-own-token-1' }, { cookie: alice });
    expect(first.body.fileUploadToken).toBe('my-own-token-1');
    const dir = (first.body.files[0].path.match(/(tmp-[a-f0-9]{32})/) || [])[1];
    expect(second.body.files[0].path).toContain(dir);
    expect(names(path.join(api.uploadsDir, dir))).toEqual([ 'a.cpp', 'b.cpp' ]);
    const other = await uploadNew([ { name: 'a.cpp' } ], { fileUploadToken: 'my-own-token-1' }, { cookie: bob });
    expect(other.body.files[0].path).not.toContain(dir); // the directory belongs to the user and the token
  });

  it('refuses a token that is not a token', async () => {
    for (const token of [ '../x', 'a b', 'x', 'y'.repeat(65) ]) {
      const { status } = await uploadNew([ { name: 'a.cpp' } ], { fileUploadToken: token }, { cookie: alice });
      expect(status, token).toBe(400);
    }
  });

  it('moves the files to the new patch when it is saved, and rewrites the URLs in github', async () => {
    const up = await uploadNew([ { name: 'A.hpp', content: 'aaa' }, { name: 'B.cpp', content: 'bbb' } ], undefined, { cookie: alice });
    const [ a, b ] = up.body.files.map(f => f.path);
    const github = [ a, `http://www.rebeltech.org${b}`, 'https://github.com/o/r/blob/main/Other.cpp' ];
    const saved = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'With files', github }, fileUploadToken: up.body.fileUploadToken } });
    expect(saved.status).toBe(200);
    const newId = saved.body._id;
    expect(saved.body.patch.github).toEqual([
      `/api/patch/${newId}/files/A.hpp`,
      `http://www.rebeltech.org/api/patch/${newId}/files/B.cpp`,
      'https://github.com/o/r/blob/main/Other.cpp',
    ]);
    expect((await api.collection.findOne({ _id: newId })).github).toEqual(saved.body.patch.github);
    expect(names(path.join(api.uploadsDir, newId))).toEqual([ 'A.hpp', 'B.cpp' ]);
    expect(tree(api.uploadsDir).filter(entry => entry.startsWith('tmp-'))).toEqual([]); // the tmp directory is gone
    const get = await api.request('GET', `/patch/${newId}/files/A.hpp`);
    expect(get.body).toBe('aaa');
  });

  it('does not move another user\'s files', async () => {
    const up = await uploadNew([ { name: 'A.hpp' } ], undefined, { cookie: alice });
    const saved = await api.request('POST', '/patches', { cookie: bob, body: { patch: { name: 'Stolen', github: up.body.files.map(f => f.path) }, fileUploadToken: up.body.fileUploadToken } });
    expect(saved.status).toBe(200);
    expect(names(path.join(api.uploadsDir, saved.body._id))).toEqual([]);
    expect(tree(api.uploadsDir).filter(entry => entry.startsWith('tmp-') && !entry.includes('/'))).toHaveLength(1); // still alice's
  });

  it('saves a patch with an unused or empty token, and refuses an invalid one', async () => {
    const fine = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'No files' }, fileUploadToken: 'abcdefgh12' } });
    expect(fine.status).toBe(200);
    const bad = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Bad token' }, fileUploadToken: '../..' } });
    expect(bad.status).toBe(400);
    expect(api.collection.docs.some(doc => doc.name === 'Bad token')).toBe(false);
  });

  it('removes tmp directories that nobody claimed after UPLOAD_TMP_MAX_AGE_SECONDS', async () => {
    const up = await uploadNew([ { name: 'A.hpp' } ], undefined, { cookie: alice });
    const dir = path.join(api.uploadsDir, up.body.files[0].path.match(/(tmp-[a-f0-9]{32})/)[1]);
    expect(patchFiles.purgeStaleTmp()).toBe(0);
    const old = new Date(Date.now() - 25 * 3600 * 1000);
    fs.utimesSync(dir, old, old);
    expect(patchFiles.purgeStaleTmp()).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(path.join(api.uploadsDir, id))).toBe(false); // patch directories are never purged
  });
});

describe('github URLs', () => {
  const save = github => api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'u' + Math.random(), github } } });
  const hex = 'ab'.repeat(12);

  it('accept the old WordPress form and the new API form, as paths and on our hosts', async () => {
    const good = [
      'https://www.rebeltech.org/wp-content/uploads/patch-files/563b9a3031062254525b5831/Gain.hpp',
      `/api/patch/${hex}/files/Gain.hpp`,
      `/api/patch/tmp-${'0f'.repeat(16)}/files/Gain.hpp`,
      `https://www.rebeltech.org/api/patch/${hex}/files/Gain.hpp`,
      `http://dev.rebeltech.org/api/patch/${hex}/files/my-file_2.cpp`,
      `https://www.rebeltech.org/api/patch/${hex}/files/a/b.hpp`, // a nested name (lib/file-names.js)
    ];
    const { status, body } = await save(good);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.patch.github).toEqual(good);
  });

  it('refuses look-alikes', async () => {
    const bad = [
      '/api/patch/abc/files/Gain.hpp',
      `/api/patch/${hex}/files/../Gain.hpp`,
      `/api/patch/${hex}/files/.hidden`,
      `/api/patch/${hex}/other/Gain.hpp`,
      `/etc/passwd`,
      `//evil.example/api/patch/${hex}/files/Gain.hpp`,
      `https://evil.example/api/patch/${hex}/files/Gain.hpp`,
      `https://www.rebeltech.org/api/patch/${hex}/files/a/../b.hpp`,
      `https://www.rebeltech.org/api/patch/${hex}/files/a/b/c/d.hpp`,
      `https://www.rebeltech.org/api/patch/${hex}/files/`,
    ];
    for (const url of bad) {
      const { status, body } = await save([ url ]);
      expect(status, url).toBe(400);
      expect(body).toMatchObject({ field: 'github', index: 0 });
    }
  });
});
