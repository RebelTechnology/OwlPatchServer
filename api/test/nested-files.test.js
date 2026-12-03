// `/` in a patch's file names (docs/api.md, "File names"): `lib/voice.pd` is stored as UPLOAD_PATH/<id>/lib/voice.pd
// and served under GET and PUT /patch/:id/files/lib/voice.pd. The name rule, every traversal case (`..`, `%2e%2e`,
// `%2F`, absolute paths, backslash, NUL, overlong, too deep), symlinks planted below the upload root, the per-file
// lock and ETag of a nested file, the recursive move at POST /patches, and listing, reading, writing and deleting a
// nested file. The traversal requests go out as raw HTTP, so no client normalises the path before the API sees it.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);

let api;
let alice; // user 7, owns the patch
let bob; // user 8
let id; // alice's patch, with Main.pd listed in `github` and on disk
let patchFiles;
let fileNames;
let outside; // a directory next to the upload root, with a secret in it

const MAIN = '#N canvas 0 0 450 300 12;\n#X obj 10 10 voice;\n';
const VOICE = '#N canvas 0 0 450 300 12;\n#X obj 10 10 osc~ 440;\n';
const create = { 'If-None-Match': '*' };

const tag = content => `"${createHash('sha256').update(content).digest('hex')}"`;
const url = name => `/api/patch/${id}/files/${name}`;
const put = (name, content, { headers = {}, ...opts } = {}) =>
  api.request('PUT', `/patch/${id}/files/${name}`, { body: content, raw: true, headers: { 'Content-Type': 'text/plain', ...headers }, cookie: alice, ...opts });
const get = (name, opts = {}) => api.request('GET', `/patch/${id}/files/${name}`, opts);
const github = async () => (await api.collection.findOne({ _id: id })).github;
const patchDir = () => path.join(api.uploadsDir, id);
const onDisk = name => {
  const file = path.join(patchDir(), ...name.split('/'));
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
const tree = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);

/** A request with the path exactly as given (no URL parsing or normalising on the way), to the API under test. */
const raw = (method, rawPath, { headers = {}, body, cookie } = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(api.base);
  const all = { ...headers };
  if (cookie) {
    all.Cookie = `opl_session=${cookie}`;
  }
  if (method !== 'GET') {
    all['X-Requested-With'] = 'XMLHttpRequest';
  }
  if (body !== undefined) {
    all['Content-Type'] = 'text/plain';
    all['Content-Length'] = Buffer.byteLength(body);
  }
  const req = http.request({ host: hostname, port, method, path: rawPath, headers: all }, res => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', chunk => {
      text += chunk;
    });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
  });
  req.on('error', reject);
  if (body !== undefined) {
    req.write(body);
  }
  req.end();
});

beforeAll(async () => {
  api = await startApi({ env: { UPLOAD_MAX_FILES: '5' } });
  patchFiles = require('../lib/patch-files');
  fileNames = require('../lib/file-names');
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
  outside = path.join(path.dirname(api.uploadsDir), 'outside');
});
afterAll(() => api.close());
beforeEach(async () => {
  fs.rmSync(api.uploadsDir, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
  fs.mkdirSync(path.join(outside, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.pd'), 'secret');
  fs.writeFileSync(path.join(outside, 'lib', 'voice.pd'), 'outside voice');
  await api.collection.remove({});
  id = (await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Mine', compilationType: 'pdlang' } } })).body._id;
  fs.mkdirSync(patchDir(), { recursive: true });
  fs.writeFileSync(path.join(patchDir(), 'Main.pd'), MAIN);
  await api.collection.update({ _id: id }, { $set: { github: [ url('Main.pd') ] } });
});

const outsideUnchanged = () => {
  expect(tree(outside)).toEqual([ 'lib', 'lib/voice.pd', 'secret.pd' ]);
  expect(fs.readFileSync(path.join(outside, 'secret.pd'), 'utf8')).toBe('secret');
  expect(fs.readFileSync(path.join(outside, 'lib', 'voice.pd'), 'utf8')).toBe('outside voice');
};

describe('the name rule (lib/file-names.js)', () => {
  it('takes one to three segments of [A-Za-z0-9._-], none starting with a dot', () => {
    for (const name of [ 'Main.pd', 'lib/voice.pd', 'lib/osc/saw.pd', '_a/-b/c.d.pd', 'x'.repeat(196) + '.pd' ]) {
      expect(fileNames.isValidName(name), name).toBe(true);
    }
  });

  it('refuses empty, `.` and `..` segments, absolute paths, backslashes, NUL, other characters, too long and too deep', () => {
    const bad = [
      '', '/', 'lib/', '/lib/voice.pd', '//voice.pd', 'lib//voice.pd', // empty segments, absolute
      '.', '..', './voice.pd', '../voice.pd', 'lib/../voice.pd', 'lib/./voice.pd', 'lib/..', '../../etc/passwd', // dots
      '.hidden.pd', 'lib/.hidden.pd', '.lib/voice.pd', // dot-files
      'lib\\voice.pd', '..\\voice.pd', 'C:\\voice.pd', 'C:/voice.pd', // backslash, drive
      'voice.pd\0', 'lib\0/voice.pd', 'lib/voice.pd\0.pd', // NUL
      'lib/vo ice.pd', 'lib/voi%2e.pd', 'lib/voice.pd?x', 'lib/vöice.pd', // other characters
      'x'.repeat(198) + '.pd', 'a/' + 'x'.repeat(196) + '.pd', // over 200 characters
      'a/b/c/d.pd', 'a/b/c/d/e/f.pd', // over three segments
    ];
    for (const name of bad) {
      expect(fileNames.isValidName(name), JSON.stringify(name)).toBe(false);
    }
    expect(fileNames.isValidName(undefined)).toBe(false);
    expect(fileNames.isValidName([ 'lib', 'voice.pd' ])).toBe(false);
  });

  it('checks route segments one by one: an encoded `/` or `..` inside a segment is no way out', () => {
    expect(fileNames.fromSegments([ 'lib', 'voice.pd' ])).toBe('lib/voice.pd');
    expect(fileNames.fromSegments([ 'Main.pd' ])).toBe('Main.pd');
    expect(fileNames.fromSegments('Main.pd')).toBe('Main.pd');
    for (const segments of [ [], [ 'lib/voice.pd' ], [ '..', 'voice.pd' ], [ 'lib', '' ], [ 'a', 'b', 'c', 'd.pd' ], [ 'lib\\voice.pd' ], [ 'x\0.pd' ], [ '/etc', 'passwd' ] ]) {
      expect(fileNames.fromSegments(segments), JSON.stringify(segments)).toBeNull();
    }
  });

  it('keeps uploads (multipart) flat: a path in an uploaded name is dropped', () => {
    expect(patchFiles.sanitizeName('lib/voice.pd')).toBe('voice.pd');
    expect(patchFiles.sanitizeName('lib\\voice.pd')).toBe('voice.pd');
  });
});

describe('github entries', () => {
  const save = list => api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'g' + Math.random(), github: list } } });
  const hex = 'cd'.repeat(12);

  it('accept a stored file with a nested name, as a path and on our hosts', async () => {
    const good = [ `/api/patch/${hex}/files/lib/voice.pd`, `/api/patch/${hex}/files/a/b/c.pd`, `https://www.rebeltech.org/api/patch/${hex}/files/lib/voice.pd` ];
    const { status, body } = await save(good);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.patch.github).toEqual(good);
  });

  it('refuse a nested name that breaks the rule', async () => {
    const bad = [
      `/api/patch/${hex}/files/lib/../voice.pd`, `/api/patch/${hex}/files/lib//voice.pd`, `/api/patch/${hex}/files/lib/`,
      `/api/patch/${hex}/files//etc/passwd`, `/api/patch/${hex}/files/a/b/c/d.pd`, `/api/patch/${hex}/files/lib%2Fvoice.pd`,
      `/api/patch/${hex}/files/%2e%2e/voice.pd`, `/api/patch/${hex}/files/lib\\voice.pd`, `/api/patch/${hex}/files/lib/.x.pd`,
      `/api/patch/${hex}/files/a/${'x'.repeat(200)}.pd`, `https://www.rebeltech.org/api/patch/${hex}/files/lib/../../x.pd`,
    ];
    for (const entry of bad) {
      const { status, body } = await save([ entry ]);
      expect(status, entry).toBe(400);
      expect(body).toMatchObject({ field: 'github', index: 0 });
    }
  });
});

describe('a nested file: list, read, write, delete', () => {
  it('creates lib/voice.pd with If-None-Match: * as UPLOAD_PATH/<id>/lib/voice.pd, lists it and serves it', async () => {
    const { status, headers, body } = await put('lib/voice.pd', VOICE, { headers: create });
    expect(status).toBe(201);
    expect(headers.get('etag')).toBe(tag(VOICE));
    expect(headers.get('location')).toBe(url('lib/voice.pd'));
    expect(body).toEqual({ success: true, name: 'lib/voice.pd', path: url('lib/voice.pd'), etag: tag(VOICE) });
    expect(onDisk('lib/voice.pd')).toBe(VOICE);
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/voice.pd' ]);
    expect(await github()).toEqual([ url('Main.pd'), url('lib/voice.pd') ]);
    // Listed with the patch.
    expect((await api.request('GET', `/patch/${id}`)).body.result.github).toEqual([ url('Main.pd'), url('lib/voice.pd') ]);
    // Served, with its tag, to anyone.
    const read = await get('lib/voice.pd');
    expect(read.status).toBe(200);
    expect(read.body).toBe(VOICE);
    expect(read.headers.get('etag')).toBe(tag(VOICE));
    expect(read.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect((await get('lib/voice.pd', { headers: { 'If-None-Match': tag(VOICE) } })).status).toBe(304);
    // Three segments.
    expect((await put('lib/osc/saw.pd', 'saw', { headers: create })).status).toBe(201);
    expect(onDisk('lib/osc/saw.pd')).toBe('saw');
    expect((await get('lib/osc/saw.pd')).body).toBe('saw');
  });

  it('replaces it with If-Match of its tag, answers 412 with the current tag on a stale one', async () => {
    await put('lib/voice.pd', VOICE, { headers: create });
    const replaced = await put('lib/voice.pd', 'v2', { headers: { 'If-Match': tag(VOICE) } });
    expect(replaced.status).toBe(200);
    expect(replaced.headers.get('etag')).toBe(tag('v2'));
    const stale = await put('lib/voice.pd', 'v3', { headers: { 'If-Match': tag(VOICE) } });
    expect(stale.status).toBe(412);
    expect(stale.headers.get('etag')).toBe(tag('v2'));
    expect(onDisk('lib/voice.pd')).toBe('v2');
    expect((await put('lib/voice.pd', 'again', { headers: create })).status).toBe(412);
    expect(await github()).toEqual([ url('Main.pd'), url('lib/voice.pd') ]);
    // No temporary file left in the folder.
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/voice.pd' ]);
  });

  it('is for the owner only, like a flat file', async () => {
    expect((await put('lib/voice.pd', VOICE, { headers: create, cookie: bob })).status).toBe(401);
    expect((await put('lib/voice.pd', VOICE, { headers: create, cookie: undefined })).status).toBe(401);
    expect(fs.existsSync(path.join(patchDir(), 'lib'))).toBe(false);
  });

  it('applies the upload checks to the last segment, and answers 404 for a missing nested file', async () => {
    expect((await put('lib/notes.txt', 'x', { headers: create })).body.message).toBe('File extension not valid.');
    expect((await put('lib.pd/notes', 'x', { headers: create })).body.message).toBe('File extension not valid.');
    expect((await put('lib/x.php', 'x', { headers: create })).body.message).toBe('File type not allowed.');
    expect((await get('lib/nope.pd')).status).toBe(404);
    expect((await get('Main.pd/x.pd')).status).toBe(404); // a file where a folder would be
    expect(fs.existsSync(path.join(patchDir(), 'lib'))).toBe(false);
  });

  it('answers 409 when a file is where a folder must go, or a folder where the file must go', async () => {
    const intoFile = await put('Main.pd/voice.pd', 'x', { headers: create });
    expect(intoFile.status).toBe(409);
    expect(intoFile.body.message).toBe('A file or folder of that name is in the way.');
    expect((await put('x.pd/voice.pd', 'x', { headers: create })).status).toBe(201);
    const ontoFolder = await put('x.pd', 'x', { headers: create });
    expect(ontoFolder.status).toBe(409);
    expect(onDisk('Main.pd')).toBe(MAIN);
    expect(await github()).toEqual([ url('Main.pd'), url('x.pd/voice.pd') ]);
  });

  it('removes the file and its emptied folders when github is full', async () => {
    for (const name of [ 'a.pd', 'b.pd', 'c.pd', 'd.pd' ]) {
      expect((await put(name, name, { headers: create })).status).toBe(201);
    }
    const full = await put('lib/deep/voice.pd', VOICE, { headers: create });
    expect(full.status).toBe(400);
    expect(full.body.message).toBe('At most 5 files per patch.');
    expect(fs.existsSync(path.join(patchDir(), 'lib'))).toBe(false);
  });

  it('keeps a folder that still holds a file when another file of it is removed', async () => {
    expect((await put('lib/voice.pd', VOICE, { headers: create })).status).toBe(201);
    fs.writeFileSync(path.join(patchDir(), 'lib', 'other.pd'), 'other');
    patchFiles.removeFile(id, 'lib/voice.pd');
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/other.pd' ]);
    patchFiles.removeFile(id, 'lib/other.pd');
    expect(tree(patchDir())).toEqual([ 'Main.pd' ]);
    patchFiles.removeFile(id, 'Main.pd');
    expect(fs.existsSync(patchDir())).toBe(true); // never the patch's directory itself
  });

  it('is deleted with the patch', async () => {
    await put('lib/voice.pd', VOICE, { headers: create });
    const deleted = await api.request('DELETE', `/patch/${id}`, { cookie: alice });
    expect(deleted.status).toBe(200);
    expect(fs.existsSync(patchDir())).toBe(false);
    expect((await get('lib/voice.pd')).status).toBe(404);
  });
});

describe('the per-file lock and ETag of a nested file', () => {
  it('lets one of concurrent saves with the same tag win, and one of concurrent creates', async () => {
    await put('lib/voice.pd', VOICE, { headers: create });
    const answers = await Promise.all([ 'one', 'two', 'three' ].map(content => put('lib/voice.pd', content, { headers: { 'If-Match': tag(VOICE) } })));
    expect(answers.map(a => a.status).sort()).toEqual([ 200, 412, 412 ]);
    const winner = answers.find(a => a.status === 200);
    expect(tag(onDisk('lib/voice.pd'))).toBe(winner.headers.get('etag'));
    expect(answers.filter(a => a.status === 412).every(a => a.headers.get('etag') === winner.headers.get('etag'))).toBe(true);
    const creates = await Promise.all([ 'a', 'b' ].map(content => put('lib/race.pd', content, { headers: create })));
    expect(creates.map(a => a.status).sort()).toEqual([ 201, 412 ]);
    expect(await github()).toEqual([ url('Main.pd'), url('lib/voice.pd'), url('lib/race.pd') ]);
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/race.pd', 'lib/voice.pd' ]);
  });

  it('locks per full name: lib/voice.pd and voice.pd are different files', async () => {
    const both = await Promise.all([ put('lib/voice.pd', 'nested', { headers: create }), put('voice.pd', 'flat', { headers: create }) ]);
    expect(both.map(a => a.status)).toEqual([ 201, 201 ]);
    expect(both[0].headers.get('etag')).toBe(tag('nested'));
    expect(both[1].headers.get('etag')).toBe(tag('flat'));
    expect((await get('lib/voice.pd')).body).toBe('nested');
    expect((await get('voice.pd')).body).toBe('flat');
  });
});

describe('traversal', () => {
  const secretPlaces = () => {
    // Files a traversal would reach: next to the patch's directory, at the upload root, outside the root.
    fs.mkdirSync(path.join(api.uploadsDir, 'ffffffffffffffffffffffff', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(api.uploadsDir, 'ffffffffffffffffffffffff', 'secret.pd'), 'secret');
    fs.writeFileSync(path.join(api.uploadsDir, 'ffffffffffffffffffffffff', 'lib', 'voice.pd'), 'secret');
    fs.writeFileSync(path.join(api.uploadsDir, 'secret.pd'), 'secret');
  };
  // Each rest of /patch/<id>/files/<rest>, as sent on the wire.
  const attempts = [
    '../secret.pd', '../../secret.pd', '../../../outside/secret.pd', 'lib/../../secret.pd', '../ffffffffffffffffffffffff/secret.pd', // ..
    '%2e%2e/secret.pd', '%2E%2E/%2e%2e/secret.pd', '.%2e/secret.pd', 'lib/%2e%2e/%2e%2e/secret.pd', // encoded dots
    '..%2Fsecret.pd', '%2e%2e%2F%2e%2e%2Fsecret.pd', 'lib%2Fvoice.pd', 'lib%2F..%2F..%2Fsecret.pd', // encoded slash
    '/secret.pd', '//etc/passwd', '%2Fetc%2Fpasswd', '%2F..%2Fsecret.pd', // absolute
    '..\\secret.pd', 'lib\\voice.pd', '..%5C..%5Csecret.pd', 'lib%5Cvoice.pd', // backslash
    'secret.pd%00', 'lib%00/voice.pd', 'voice.pd%00.pd', '%00', // NUL
    'a/' + 'x'.repeat(200) + '.pd', 'x'.repeat(201) + '.pd', // overlong
    'a/b/c/d.pd', 'a/b/c/d/e/f/g.pd', // too deep
    './Main.pd', 'lib/./voice.pd', '.hidden/voice.pd', 'lib/.voice.pd', 'lib//voice.pd', // dot and empty segments
  ];

  it('GET serves nothing outside the patch\'s directory and nothing for a name that breaks the rule', async () => {
    secretPlaces();
    for (const rest of attempts) {
      const { status, body } = await raw('GET', `/patch/${id}/files/${rest}`);
      expect([ 400, 404 ], rest).toContain(status);
      expect(body, rest).not.toContain('secret');
    }
    // And the id part cannot be a way up either.
    for (const rawPath of [ '/patch/../files/secret.pd', '/patch/%2e%2e/files/secret.pd', `/patch/${id}%2F..%2F/files/secret.pd` ]) {
      const { status, body } = await raw('GET', rawPath);
      expect([ 400, 404 ], rawPath).toContain(status);
      expect(body, rawPath).not.toContain('secret');
    }
  });

  it('PUT writes nothing for any of them, inside or outside the patch\'s directory', async () => {
    secretPlaces();
    const before = tree(api.uploadsDir);
    for (const rest of attempts) {
      for (const headers of [ create, { 'If-Match': '*' }, { 'If-Match': tag('secret') } ]) {
        const { status } = await raw('PUT', `/patch/${id}/files/${rest}`, { headers, body: 'pwned', cookie: alice });
        expect([ 400, 404 ], `${rest} ${JSON.stringify(headers)}`).toContain(status);
      }
    }
    expect(tree(api.uploadsDir)).toEqual(before);
    expect(fs.readFileSync(path.join(api.uploadsDir, 'secret.pd'), 'utf8')).toBe('secret');
    outsideUnchanged();
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('PUT answers 400 "Invalid file name." for an encoded slash, not a nested file', async () => {
    const { status, body } = await raw('PUT', `/patch/${id}/files/lib%2Fvoice.pd`, { headers: create, body: 'x', cookie: alice });
    expect(status).toBe(400);
    expect(JSON.parse(body).message).toBe('Invalid file name.');
    expect(fs.existsSync(path.join(patchDir(), 'lib'))).toBe(false);
  });
});

describe('symlinks below the upload root', () => {
  it('a symlinked folder in a patch\'s directory: never read, written or created through', async () => {
    fs.symlinkSync(path.join(outside, 'lib'), path.join(patchDir(), 'lib'));
    expect((await get('lib/voice.pd')).status).toBe(404);
    for (const headers of [ create, { 'If-Match': '*' }, { 'If-Match': tag('outside voice') } ]) {
      const { status, body } = await put('lib/voice.pd', 'pwned', { headers });
      expect(status, JSON.stringify(headers)).toBe(400);
      expect(body.message).toBe('Invalid file path.');
    }
    expect((await put('lib/new.pd', 'pwned', { headers: create })).status).toBe(400);
    patchFiles.removeFile(id, 'lib/voice.pd');
    outsideUnchanged();
    expect(await github()).toEqual([ url('Main.pd') ]);
  });

  it('a symlinked file: never read, replaced or followed', async () => {
    fs.symlinkSync(path.join(outside, 'secret.pd'), path.join(patchDir(), 'link.pd'));
    fs.mkdirSync(path.join(patchDir(), 'lib'));
    fs.symlinkSync(path.join(outside, 'secret.pd'), path.join(patchDir(), 'lib', 'link.pd'));
    for (const name of [ 'link.pd', 'lib/link.pd' ]) {
      expect((await get(name)).status, name).toBe(404);
      expect((await put(name, 'pwned', { headers: { 'If-Match': '*' } })).status, name).toBe(400);
      expect((await put(name, 'pwned', { headers: create })).status, name).toBe(400);
      expect(patchFiles.filePath(id, name), name).toBeNull();
      patchFiles.removeFile(id, name);
      expect(fs.lstatSync(path.join(patchDir(), ...name.split('/'))).isSymbolicLink(), name).toBe(true);
    }
    outsideUnchanged();
  });

  it('a symlink where a folder would be made, deeper down', async () => {
    fs.mkdirSync(path.join(patchDir(), 'lib'));
    fs.symlinkSync(outside, path.join(patchDir(), 'lib', 'osc'));
    expect((await put('lib/osc/saw.pd', 'pwned', { headers: create })).status).toBe(400);
    expect((await put('lib/osc/lib/voice.pd', 'pwned', { headers: create })).status).toBe(400); // also too deep
    expect((await get('lib/osc/secret.pd')).status).toBe(404);
    outsideUnchanged();
  });

  it('a patch\'s directory that is a symlink', async () => {
    fs.rmSync(patchDir(), { recursive: true });
    fs.symlinkSync(outside, patchDir());
    expect((await get('secret.pd')).status).toBe(404);
    expect((await get('lib/voice.pd')).status).toBe(404);
    expect((await put('secret.pd', 'pwned', { headers: { 'If-Match': '*' } })).status).toBe(400);
    expect((await put('lib/voice.pd', 'pwned', { headers: create })).status).toBe(400);
    expect((await put('new.pd', 'pwned', { headers: create })).status).toBe(400);
    // An upload into it fails too (multipart, flat).
    const data = new FormData();
    data.append('files', new Blob([ 'pwned' ]), 'secret.pd');
    const up = await api.request('POST', `/patch/${id}/files`, { form: data, cookie: alice });
    expect(up.body.files).toEqual([ { name: 'secret.pd', err: true, msg: 'Error while uploading file.' } ]);
    outsideUnchanged();
  });
});

describe('the move at POST /patches', () => {
  it('moves a tmp directory\'s files and folders to the new patch, and rewrites the nested URLs', async () => {
    const token = 'nested-token-1';
    const up = await api.request('POST', '/uploads', {
      cookie: alice,
      form: (() => {
        const data = new FormData();
        data.append('fileUploadToken', token);
        data.append('files', new Blob([ MAIN ]), 'Main.pd');
        return data;
      })(),
    });
    expect(up.status).toBe(200);
    const tmpDir = patchFiles.tmpDirFor({ wpUserId: 7 }, token);
    const tmp = path.join(api.uploadsDir, tmpDir);
    // What a nested tmp directory may hold (multipart keeps uploads flat, so this is planted): a folder with a file,
    // a deeper one, a temporary dot-file, a symlink, and a folder too deep to be a name.
    fs.mkdirSync(path.join(tmp, 'lib', 'osc'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'lib', 'voice.pd'), VOICE);
    fs.writeFileSync(path.join(tmp, 'lib', 'osc', 'saw.pd'), 'saw');
    fs.writeFileSync(path.join(tmp, 'lib', '.voice.pd.1.abc.tmp'), 'half');
    fs.symlinkSync(path.join(outside, 'secret.pd'), path.join(tmp, 'lib', 'link.pd'));
    fs.symlinkSync(outside, path.join(tmp, 'out'));
    fs.mkdirSync(path.join(tmp, 'a', 'b', 'c'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'a', 'b', 'c', 'd.pd'), 'deep');
    const files = [ `/api/patch/${tmpDir}/files/Main.pd`, `/api/patch/${tmpDir}/files/lib/voice.pd`, `https://www.rebeltech.org/api/patch/${tmpDir}/files/lib/osc/saw.pd` ];
    const saved = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Nested', github: files }, fileUploadToken: token } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const newId = saved.body._id;
    expect(saved.body.patch.github).toEqual([
      `/api/patch/${newId}/files/Main.pd`,
      `/api/patch/${newId}/files/lib/voice.pd`,
      `https://www.rebeltech.org/api/patch/${newId}/files/lib/osc/saw.pd`,
    ]);
    expect(tree(path.join(api.uploadsDir, newId))).toEqual([ 'Main.pd', 'lib', 'lib/osc', 'lib/osc/saw.pd', 'lib/voice.pd' ]);
    expect(fs.existsSync(tmp)).toBe(false);
    expect((await api.request('GET', `/patch/${newId}/files/lib/voice.pd`)).body).toBe(VOICE);
    expect((await api.request('GET', `/patch/${newId}/files/lib/osc/saw.pd`)).body).toBe('saw');
    outsideUnchanged();
  });

  it('moves nothing from a tmp directory that is a symlink, and leaves its target alone', async () => {
    const token = 'nested-token-2';
    const tmpDir = patchFiles.tmpDirFor({ wpUserId: 7 }, token);
    fs.symlinkSync(outside, path.join(api.uploadsDir, tmpDir));
    const saved = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Linked' }, fileUploadToken: token } });
    expect(saved.status).toBe(200);
    expect(tree(path.join(api.uploadsDir, saved.body._id))).toEqual([]);
    expect(fs.existsSync(path.join(api.uploadsDir, tmpDir))).toBe(false); // the link is removed, not followed
    outsideUnchanged();
  });
});

// The findings of the cycle 32 nested-names security review (F1 to F4); each test fails on the code before the fix.
describe('canonical patch ids (review F1)', () => {
  const files = (patchId, name) => `/patch/${patchId}/files/${name}`;

  it('stores an upper-case id\'s file in the lower-case directory, and DELETE leaves nothing behind', async () => {
    const upper = id.toUpperCase();
    const created = await api.request('PUT', files(upper, 'lib/x.pd'), { body: 'x', raw: true, headers: { 'Content-Type': 'text/plain', ...create }, cookie: alice });
    expect(created.status).toBe(201);
    expect(created.body.path).toBe(url('lib/x.pd'));
    expect(fs.existsSync(path.join(api.uploadsDir, upper))).toBe(false);
    expect(onDisk('lib/x.pd')).toBe('x');
    expect(await github()).toEqual([ url('Main.pd'), url('lib/x.pd') ]);
    expect((await api.request('GET', files(upper, 'lib/x.pd'))).body).toBe('x');
    expect((await api.request('DELETE', `/patch/${id}`, { cookie: alice })).status).toBe(200);
    expect((await api.request('GET', files(upper, 'lib/x.pd'))).status).toBe(404);
    expect((await api.request('GET', files(id, 'lib/x.pd'))).status).toBe(404);
    expect(fs.readdirSync(api.uploadsDir).filter(dir => dir.toLowerCase() === id)).toEqual([]);
  });

  it('deletes by an upper-case id too, and never reads an upper-case directory planted on disk', async () => {
    const upper = id.toUpperCase();
    fs.mkdirSync(path.join(api.uploadsDir, upper));
    fs.writeFileSync(path.join(api.uploadsDir, upper, 'planted.pd'), 'planted');
    expect((await api.request('GET', files(upper, 'planted.pd'))).status).toBe(404);
    expect(patchFiles.filePath(upper, 'planted.pd')).toBeNull();
    expect(patchFiles.readWithTag(upper, 'planted.pd')).toBeNull();
    expect((await api.request('DELETE', `/patch/${upper}`, { cookie: alice })).status).toBe(200);
    expect(fs.existsSync(patchDir())).toBe(false);
  });
});

describe('the file cap of a patch (review F2)', () => {
  // UPLOAD_MAX_FILES is 5 in this file.
  const savePatch = list => api.request('PUT', `/patch/${id}`, { cookie: alice, body: { patch: { _id: id, name: 'Mine', compilationType: 'pdlang', author: { wordpressId: 7 }, github: list } } });
  const fileCount = () => tree(patchDir()).filter(name => fs.statSync(path.join(patchDir(), name)).isFile()).length;

  it('is not bypassed by emptying github: dropping an entry removes its file', async () => {
    for (const name of [ 'a.pd', 'lib/b.pd', 'lib/osc/c.pd', 'd.pd' ]) {
      expect((await put(name, name, { headers: create })).status, name).toBe(201);
    }
    expect(fileCount()).toBe(5);
    const emptied = await savePatch([]);
    expect(emptied.status, JSON.stringify(emptied.body)).toBe(200);
    expect(await github()).toEqual([]);
    expect(tree(patchDir())).toEqual([]);
    for (const name of [ 'e.pd', 'f.pd', 'g.pd', 'h.pd', 'i.pd' ]) {
      expect((await put(name, name, { headers: create })).status, name).toBe(201);
    }
    const over = await put('j.pd', 'j', { headers: create });
    expect(over.status).toBe(400);
    expect(over.body.message).toBe('At most 5 files per patch.');
    expect(fileCount()).toBe(5);
  });

  it('removes only the dropped entries\' files, keeps a file listed in another form, and the folders still in use', async () => {
    for (const name of [ 'lib/a.pd', 'lib/b.pd', 'c.pd' ]) {
      await put(name, name, { headers: create });
    }
    const kept = [ url('Main.pd'), `https://www.rebeltech.org${url('lib/b.pd')}` ];
    expect((await savePatch(kept)).status).toBe(200);
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/b.pd' ]);
    expect(await github()).toEqual(kept);
  });

  it('counts the files on disk, not only the github entries', async () => {
    for (const name of [ 'w.pd', 'x.pd', 'y.pd', 'z.pd' ]) { // files not listed in github (left by an upload, say)
      fs.writeFileSync(path.join(patchDir(), name), name);
    }
    const over = await put('lib/new.pd', 'new', { headers: create });
    expect(over.status).toBe(400);
    expect(over.body.message).toBe('At most 5 files per patch.');
    expect(fs.existsSync(path.join(patchDir(), 'lib'))).toBe(false);
    // A multipart upload to the patch is held to the same count; replacing a file there is not a new file.
    const data = new FormData();
    data.append('files', new Blob([ 'w2' ]), 'w.pd');
    data.append('files', new Blob([ 'v' ]), 'v.pd');
    const up = await api.request('POST', `/patch/${id}/files`, { form: data, cookie: alice });
    expect(up.body.files.map(f => [ f.name, f.err ])).toEqual([ [ 'w.pd', false ], [ 'v.pd', true ] ]);
    expect(up.body.files[1].msg).toBe('At most 5 files per patch.');
    expect(onDisk('w.pd')).toBe('w2');
    expect(fileCount()).toBe(5);
    // Replacing a file is not a new one either.
    expect((await put('Main.pd', 'main 2', { headers: { 'If-Match': tag(MAIN) } })).status).toBe(200);
  });

  it('bounds the stored-file entries of github to the cap', async () => {
    const six = [ 'a', 'b', 'c', 'd', 'e', 'f' ].map(name => url(`${name}.pd`));
    const saved = await savePatch(six);
    expect(saved.status).toBe(400);
    expect(saved.body).toMatchObject({ field: 'github', message: 'At most 5 files per patch.' });
    expect(await github()).toEqual([ url('Main.pd') ]);
    const created = await api.request('POST', '/patches', { cookie: alice, body: { patch: { name: 'Six', github: six } } });
    expect(created.status).toBe(400);
    expect(created.body).toMatchObject({ field: 'github' });
    // GitHub entries are not stored files and do not count.
    const gh = [ 'a', 'b', 'c', 'd', 'e', 'f' ].map(name => `https://github.com/o/r/blob/main/${name}.pd`);
    expect((await savePatch([ url('Main.pd'), ...gh ])).status).toBe(200);
    expect(onDisk('Main.pd')).toBe(MAIN);
  });
});

describe('reading a source for a build (review F3)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does not follow a symlink swapped in for the file after the lstat checks', async () => {
    const sources = require('../lib/patch-sources');
    const target = path.join(patchDir(), 'Main.pd');
    const realLstat = fs.lstatSync;
    let fileStat = null;
    // Every lstat of the file sees the regular file; right after the first one, it is replaced by a symlink.
    vi.spyOn(fs, 'lstatSync').mockImplementation((file, ...rest) => {
      if (path.resolve(String(file)) !== target) {
        return realLstat(file, ...rest);
      }
      if (fileStat === null) {
        fileStat = realLstat(file, ...rest);
        fs.renameSync(target, `${target}.moved`);
        fs.symlinkSync(path.join(outside, 'secret.pd'), target);
      }
      return fileStat;
    });
    const readFile = vi.spyOn(fs, 'readFileSync');
    await expect(sources.readSources({ github: [ url('Main.pd') ] })).rejects.toThrow(`Download of ${url('Main.pd')} failed.`);
    expect(fileStat).not.toBeNull();
    expect(readFile.mock.calls.filter(([ file ]) => typeof file === 'string')).toEqual([]); // by descriptor only
    outsideUnchanged();
  });

  it('reads a stored file through a descriptor opened with O_NOFOLLOW', async () => {
    const sources = require('../lib/patch-sources');
    const open = vi.spyOn(fs, 'openSync');
    const readFile = vi.spyOn(fs, 'readFileSync');
    expect(await sources.readSources({ github: [ url('Main.pd') ] })).toEqual([ { name: 'Main.pd', content: Buffer.from(MAIN) } ]);
    // The file is opened relative to the descriptor of its folder (/proc/self/fd/<n>/Main.pd), with O_NOFOLLOW.
    const opened = open.mock.calls.filter(([ file ]) => file === path.join(patchDir(), 'Main.pd') || /^\/proc\/self\/fd\/\d+\/Main\.pd$/.test(String(file)));
    expect(opened).toHaveLength(1);
    expect(opened[0][1] & fs.constants.O_NOFOLLOW).toBe(fs.constants.O_NOFOLLOW);
    expect(readFile.mock.calls.filter(([ file ]) => typeof file === 'string')).toEqual([]);
  });
});

describe('a folder swapped for a symlink after the lstat checks (review F3, nested names)', () => {
  const real = () => path.join(patchDir(), 'lib');
  afterEach(() => vi.restoreAllMocks());

  /** Moves the patch's `lib` folder away and puts a symlink to the outside folder in its place. */
  const swap = () => {
    fs.renameSync(real(), `${real()}.real`);
    fs.symlinkSync(path.join(outside, 'lib'), real());
  };

  /**
   * Runs `swap` once, right before the first call of `fs[fn]` whose first argument matches, then calls through. The
   * spy also records whether it fired.
   */
  const swapBefore = (fns, match = () => true) => {
    const state = { fired: false };
    for (const fn of [].concat(fns)) {
      const original = fs[fn];
      vi.spyOn(fs, fn).mockImplementation((...args) => {
        if (!state.fired && match(String(args[0]))) {
          state.fired = true;
          swap();
        }
        return original(...args);
      });
    }
    return state;
  };

  beforeEach(async () => {
    expect((await put('lib/voice.pd', VOICE, { headers: create })).status).toBe(201);
  });

  it('is not read: the first open after the checks finds the symlink', () => {
    const state = swapBefore('openSync');
    expect(patchFiles.readStoredFile(id, 'lib/voice.pd')).toBeNull();
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });

  it('is not created in: a new file lands in the folder opened first, or is refused, never outside', async () => {
    const state = swapBefore([ 'openSync', 'writeFileSync' ], file => file.includes('.tmp'));
    await put('lib/new.pd', 'x', { headers: create });
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });

  it('is not written through: the temporary file is created relative to the folder opened first', async () => {
    const state = swapBefore([ 'openSync', 'writeFileSync' ], file => file.includes('.tmp'));
    await put('lib/voice.pd', 'changed', { headers: { 'If-Match': tag(VOICE) } });
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });

  it('is not renamed into: the rename is relative to the folder opened first', async () => {
    const state = swapBefore('renameSync');
    await put('lib/voice.pd', 'changed', { headers: { 'If-Match': tag(VOICE) } });
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });
});

describe('the remaining paths swapped for a symlink after the checks (review F3, part 3)', () => {
  const tmpDir = `tmp-${'a'.repeat(32)}`;
  const newId = 'b'.repeat(24);
  const tmp = () => path.join(api.uploadsDir, tmpDir);
  afterEach(() => vi.restoreAllMocks());

  /** Runs `swap` once, right before the first call of `fs[fn]`, then calls through. */
  const before = (fn, swap) => {
    const state = { fired: false };
    const original = fs[fn];
    vi.spyOn(fs, fn).mockImplementation((...args) => {
      if (!state.fired) {
        state.fired = true;
        swap();
      }
      return original(...args);
    });
    return state;
  };

  /** Moves `folder` away and puts a symlink to `to` in its place. */
  const replaceWithLink = (folder, to) => () => {
    fs.renameSync(folder, `${folder}.real`);
    fs.symlinkSync(to, folder);
  };

  it('does not remove an emptied folder through a parent swapped for a symlink', async () => {
    expect((await put('lib/osc/x.pd', 'x', { headers: create })).status).toBe(201);
    fs.mkdirSync(path.join(outside, 'lib', 'osc'));
    const state = before('rmdirSync', replaceWithLink(path.join(patchDir(), 'lib'), path.join(outside, 'lib')));
    patchFiles.removeFile(id, 'lib/osc/x.pd');
    expect(state.fired).toBe(true);
    expect(fs.existsSync(path.join(outside, 'lib', 'osc'))).toBe(true);
  });

  it('moves into the folder opened first when a target folder is swapped for a symlink', () => {
    fs.mkdirSync(path.join(tmp(), 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tmp(), 'lib', 'voice.pd'), VOICE);
    fs.mkdirSync(path.join(api.uploadsDir, newId, 'lib'), { recursive: true });
    const state = before('renameSync', replaceWithLink(path.join(api.uploadsDir, newId, 'lib'), path.join(outside, 'lib')));
    patchFiles.adoptTmp(tmpDir, newId, []).move();
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });

  it('moves from the folder opened first when a source folder is swapped for a symlink', () => {
    fs.mkdirSync(path.join(tmp(), 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tmp(), 'lib', 'voice.pd'), VOICE);
    const state = before('renameSync', replaceWithLink(path.join(tmp(), 'lib'), path.join(outside, 'lib')));
    patchFiles.adoptTmp(tmpDir, newId, []).move();
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });

  it('moves into the patch directory opened first when it is swapped for a symlink', () => {
    fs.mkdirSync(tmp(), { recursive: true });
    fs.writeFileSync(path.join(tmp(), 'voice.pd'), VOICE);
    fs.mkdirSync(path.join(api.uploadsDir, newId));
    const state = before('renameSync', replaceWithLink(path.join(api.uploadsDir, newId), outside));
    patchFiles.adoptTmp(tmpDir, newId, []).move();
    expect(state.fired).toBe(true);
    outsideUnchanged();
  });
});

describe('names that differ only in case (review F4)', () => {
  it('share one per-file lock', async () => {
    const events = [];
    let release;
    const slow = patchFiles.withFileLock(id, 'Lib/a.pd', () => new Promise(resolve => {
      events.push('slow start');
      release = () => {
        events.push('slow end');
        resolve();
      };
    }));
    const fast = patchFiles.withFileLock(id, 'lib/a.pd', () => {
      events.push('fast');
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(events).toEqual([ 'slow start' ]);
    release();
    await Promise.all([ slow, fast ]);
    expect(events).toEqual([ 'slow start', 'slow end', 'fast' ]);
  });

  it('cannot create a second file whose name equals another\'s but for case, on disk or in github', async () => {
    expect((await put('lib/voice.pd', VOICE, { headers: create })).status).toBe(201);
    for (const name of [ 'Lib/voice.pd', 'lib/Voice.pd', 'LIB/VOICE.pd', 'main.pd', 'Lib/other.pd' ]) {
      const { status, body } = await put(name, 'x', { headers: create });
      expect(status, name).toBe(409);
      expect(body.message, name).toBe('A file or folder of that name, in other case, is in the way.');
    }
    // Listed in github without a file on disk.
    await api.collection.update({ _id: id }, { $set: { github: [ url('Main.pd'), url('lib/voice.pd'), url('Gone.pd') ] } });
    expect((await put('gone.pd', 'x', { headers: create })).status).toBe(409);
    expect(tree(patchDir())).toEqual([ 'Main.pd', 'lib', 'lib/voice.pd' ]);
    expect(await github()).toEqual([ url('Main.pd'), url('lib/voice.pd'), url('Gone.pd') ]);
    // The same name in the same case is still a create or a replace as before.
    expect((await put('Gone.pd', 'x', { headers: create })).status).toBe(201);
    expect((await put('lib/voice.pd', 'v2', { headers: { 'If-Match': tag(VOICE) } })).status).toBe(200);
  });
});
