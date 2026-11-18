// Stars, source uploads by the API user, and build downloads.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_KEY, startApi, WORDPRESS_BASE_URL } from './helpers/harness.js';

let api;
let alice; // WordPress user 7
let bob; // WordPress user 8
let admin; // WordPress user 1, administrator
let token; // the API user

const create = (patch, opts = {}) => api.request('POST', '/patches', { body: { patch }, ...opts });
const stored = id => api.collection.findOne({ _id: id });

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

describe('stars', () => {
  let id;
  beforeEach(async () => {
    id = (await create({ name: 'Starry' }, { cookie: alice })).body._id;
  });

  it('POST /patch/:id/star adds the user\'s star and returns it', async () => {
    const before = Date.now();
    const { status, body } = await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ userId: 8, timeStamp: expect.any(Number) });
    expect(body.result.timeStamp).toBeGreaterThanOrEqual(before);
    expect((await stored(id)).starList).toEqual([body.result]);
  });

  it('keeps one star per user', async () => {
    await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    await new Promise(resolve => setTimeout(resolve, 5));
    await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    await api.request('POST', `/patch/${id}/star`, { cookie: alice });
    expect((await stored(id)).starList.map(star => star.userId)).toEqual([8, 7]);
  });

  it('DELETE /patch/:id/star removes only the user\'s star', async () => {
    await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    await api.request('POST', `/patch/${id}/star`, { cookie: alice });
    const { status, body } = await api.request('DELETE', `/patch/${id}/star`, { cookie: bob });
    expect(status).toBe(200);
    expect(body).toEqual({ success: true });
    expect((await stored(id)).starList.map(star => star.userId)).toEqual([7]);
  });

  it('removing a star that is not there succeeds', async () => {
    const { status } = await api.request('DELETE', `/patch/${id}/star`, { cookie: bob });
    expect(status).toBe(200);
  });

  it('both need a logged-in WordPress user', async () => {
    for (const method of ['POST', 'DELETE']) {
      const anonymous = await api.request(method, `/patch/${id}/star`);
      expect(anonymous.status).toBe(401);
      expect(anonymous.body.message).toBe('Access denied (1).');
      const apiUser = await api.request(method, `/patch/${id}/star`, { token });
      expect(apiUser.status).toBe(401);
      expect(apiUser.body.message).toBe('Access denied (2).');
    }
    expect((await stored(id)).starList).toEqual([]);
  });

  it('are included in the patch list and in the patch', async () => {
    await api.request('POST', `/patch/${id}/star`, { cookie: bob });
    const list = await api.request('GET', '/patches');
    expect(list.body.result[0].starList).toEqual([{ userId: 8, timeStamp: expect.any(Number) }]);
    const one = await api.request('GET', `/patch/${id}`);
    expect(one.body.result.starList).toHaveLength(1);
  });

  it('answers 200 for a patch that does not exist, and stores nothing', async () => {
    const { status, body } = await api.request('POST', '/patch/ffffffffffffffffffffffff/star', { cookie: bob });
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(api.collection.docs.map(doc => doc.starList)).toEqual([[]]);
  });

  it('answers 500 for a malformed patch id', async () => {
    const { status, body } = await api.request('POST', '/patch/abc/star', { cookie: bob });
    expect(status).toBe(500);
    expect(body).toEqual({ success: false, status: 500, message: 'Internal error.' });
  });
});

describe('POST /patch/:id/sources (API user only)', () => {
  let id;
  const files = [{ name: 'Gain.hpp', data: Buffer.from('// gain').toString('base64') }];
  const upload = (patchId, body, opts = {}) => api.request('POST', `/patch/${patchId}/sources`, { body, ...opts });

  beforeEach(async () => {
    api.wordpress.uploads.length = 0;
    id = (await create({ name: 'From the API' }, { token })).body._id;
  });

  it('sends the files to WordPress and records their URLs on the patch', async () => {
    const { status, body } = await upload(id, { files }, { token });
    expect(status).toBe(200);
    expect(body).toEqual({ success: true, message: 'Success.', successfulUploads: ['Gain.hpp'], failedUploads: [] });
    expect(api.wordpress.uploads).toEqual([{ patchId: id, files }]);
    expect((await stored(id)).github).toEqual([`${WORDPRESS_BASE_URL}/wp-content/uploads/patch-files/${id}/Gain.hpp`]);
  });

  it('does not record the same URL twice', async () => {
    await upload(id, { files }, { token });
    await upload(id, { files }, { token });
    expect((await stored(id)).github).toHaveLength(1);
  });

  it('reports files WordPress refused: 400, and records the others', async () => {
    api.wordpress.bridge.uploadSources = async () => ({ files: [{ name: 'Gain.hpp' }, { name: 'bad.exe', err: true }] });
    const { status, body } = await upload(id, { files }, { token });
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: 'Some files could not be uploaded.', successfulUploads: ['Gain.hpp'], failedUploads: ['bad.exe'] });
    expect((await stored(id)).github).toHaveLength(1);
  });

  it('answers 400 and lists the failures when every file is refused', async () => {
    api.wordpress.bridge.uploadSources = async () => ({ files: [{ name: 'bad.exe', err: true }] });
    const { status, body } = await upload(id, { files }, { token });
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: 'Error uploading source file(s).', successfulUploads: [], failedUploads: ['bad.exe'] });
  });

  it('needs authentication, and only the API user may upload', async () => {
    const anonymous = await upload(id, { files });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.message).toBe('Access denied (1).');
    const wordpress = await upload(id, { files }, { cookie: admin });
    expect(wordpress.status).toBe(401);
    expect(wordpress.body.message).toBe('Access denied (2).');
    expect(api.wordpress.uploads).toHaveLength(0);
  });

  it('only for patches created by the API user', async () => {
    const other = (await create({ name: 'Not the API' }, { cookie: alice })).body._id;
    const { status, body } = await upload(other, { files }, { token });
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied (3).');
  });

  it('validates the id and the files', async () => {
    expect((await upload('abc', { files }, { token })).body.message).toBe('Invalid patch ID.');
    expect((await upload(id, {}, { token })).body.message).toBe('No files specified.');
    expect((await upload(id, { files: [] }, { token })).body.message).toBe('No files specified.');
    expect((await upload(id, { files: [{ data: 'x' }] }, { token })).body.message).toBe('Invalid file name.');
    expect((await upload(id, { files: [{ name: 'a.hpp' }] }, { token })).body.message).toBe('Invalid file data.');
    const unknown = await upload('ffffffffffffffffffffffff', { files }, { token });
    expect(unknown.status).toBe(400);
    expect(unknown.body.message).toBe('Patch not found.');
  });
});

describe('GET /builds/:id', () => {
  let id;
  beforeEach(async () => {
    id = (await create({ name: 'Built' }, { cookie: alice })).body._id;
    fs.writeFileSync(path.join(api.dirs.sysex, 'Built.syx'), 'SYSEX-BYTES');
    fs.writeFileSync(path.join(api.dirs.js, 'Built.min.js'), 'console.log(1)');
    fs.mkdirSync(path.join(api.dirs.c, id), { recursive: true });
    fs.writeFileSync(path.join(api.dirs.c, id, 'Built.zip'), 'ZIP');
  });

  it('downloads the SysEx build by default, as an attachment, and counts the download', async () => {
    const { status, headers, body } = await api.request('GET', `/builds/${id}`);
    expect(status).toBe(200);
    expect(body).toBe('SYSEX-BYTES');
    expect(headers.get('content-disposition')).toBe('attachment; filename=Built.syx');
    expect(headers.get('content-type')).toBe('application/octet-stream');
    expect(headers.get('content-length')).toBe('11');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect((await stored(id)).downloadCount).toBe(1);
  });

  it('accepts format=syx as an alias of sysex', async () => {
    const { body } = await api.request('GET', `/builds/${id}?format=syx`);
    expect(body).toBe('SYSEX-BYTES');
  });

  it('serves the JavaScript build inline with download=0, without counting it', async () => {
    const { status, headers, body } = await api.request('GET', `/builds/${id}?format=js&download=0`);
    expect(status).toBe(200);
    expect(body).toBe('console.log(1)');
    expect(headers.get('content-type')).toContain('text/javascript');
    expect(headers.get('content-disposition')).toBeNull();
    expect((await stored(id)).downloadCount).toBe(0);
  });

  it('treats download=false as inline too, but an empty download as an attachment', async () => {
    const inline = await api.request('GET', `/builds/${id}?format=js&download=false`);
    expect(inline.headers.get('content-disposition')).toBeNull();
    const empty = await api.request('GET', `/builds/${id}?format=js&download=`);
    expect(empty.headers.get('content-disposition')).toBe('attachment; filename=Built.min.js');
  });

  it('serves the C build as a zip', async () => {
    const { headers, body } = await api.request('GET', `/builds/${id}?format=c`);
    expect(body).toBe('ZIP');
    expect(headers.get('content-type')).toBe('application/zip');
    expect(headers.get('content-disposition')).toBe('attachment; filename=Built.zip');
  });

  it('answers 404 when the build file does not exist', async () => {
    fs.rmSync(path.join(api.dirs.js, 'Built.min.js'));
    const { status, body } = await api.request('GET', `/builds/${id}?format=js`);
    expect(status).toBe(404);
    expect(body.message).toBe('Build file not available for this patch (in js format).');
  });

  it('answers 404 for an unknown patch, 400 for a malformed id, and 500 for an unknown format', async () => {
    expect((await api.request('GET', '/builds/ffffffffffffffffffffffff')).status).toBe(404);
    const malformed = await api.request('GET', '/builds/abc');
    expect(malformed.status).toBe(400);
    expect(malformed.body.message).toBe('Invalid patch ID.');
    const format = await api.request('GET', `/builds/${id}?format=exe`);
    expect(format.status).toBe(500);
    expect(format.body.message).toBe('Invalid format.');
  });

  it('does not let a seoName escape the build directory', async () => {
    // Patch names become seoNames made of [A-Za-z0-9_] only, so no path separator can be stored via the API.
    const { body } = await create({ name: '../../etc/passwd' }, { cookie: alice });
    expect(body.seoName).toBe('_etc_passwd');
  });
});

describe('PUT /builds/:id (checks before anything is compiled)', () => {
  let id;
  beforeEach(async () => {
    id = (await create({ name: 'Mine' }, { cookie: alice })).body._id;
  });

  it('needs authentication', async () => {
    const { status, body } = await api.request('PUT', `/builds/${id}`);
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied.');
  });

  it('validates the id and the format', async () => {
    expect((await api.request('PUT', '/builds/abc', { cookie: alice })).body.message).toBe('Invalid patch ID.');
    const format = await api.request('PUT', `/builds/${id}`, { cookie: alice, body: { format: 'exe' } });
    expect(format.status).toBe(500);
    expect(format.body.message).toBe('Invalid format.');
  });

  it('answers 404 for an unknown patch', async () => {
    const { status } = await api.request('PUT', '/builds/ffffffffffffffffffffffff', { cookie: alice });
    expect(status).toBe(404);
  });

  it('only for the patch\'s owner, an administrator, or (for its own patches) the API user', async () => {
    const stranger = await api.request('PUT', `/builds/${id}`, { cookie: bob });
    expect(stranger.status).toBe(401);
    expect(stranger.body.message).toBe('You are not authorized to compile this patch.');
    const apiUser = await api.request('PUT', `/builds/${id}`, { token });
    expect(apiUser.status).toBe(401);
  });
});
