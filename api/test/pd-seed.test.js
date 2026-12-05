// The Pd seed (test/seed/pd-seed.js): the 11 tracked .pd files as patches whose files the API serves from its
// upload storage byte for byte, with strong ETags; the mock OIDC user (wp_user_id 42) owns most of them and may
// save, another user's are read-only. ci/quick.d/50-stack.sh checks the same against the seeded dev stack.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const pd = require('../../test/seed/pd-seed.js');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const tag = buffer => `"${createHash('sha256').update(buffer).digest('hex')}"`;

let api;
let mock; // wp_user_id 42, the mock OIDC provider's user
let other; // wp_user_id 43

beforeAll(async () => {
  api = await startApi();
  mock = api.addUser('mock', { id: 42 });
  other = api.addUser('other', { id: 43 });
  expect(pd.storeFiles(api.uploadsDir)).toBe(11);
  for (const p of pd.patches) await api.collection.insert({ ...p });
});
afterAll(() => api.close());

describe('the Pd seed', () => {
  it('holds every tracked .pd file of the repository once', () => {
    let tracked;
    try {
      tracked = execFileSync('git', [ 'ls-files', '*.pd' ], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
    } catch (e) {
      tracked = null; // no git here: the list below is the one docs/pd-editor-route.md names
    }
    const seeded = Object.values(pd.files).flat().map(f => path.relative(repo, f.from)).sort();
    expect(seeded).toHaveLength(11);
    if (tracked) expect(seeded).toEqual(tracked.sort());
    expect(new Set(pd.patches.map(p => p.seoName)).size).toBe(pd.patches.length);
  });

  it('has a pdlang patch, keeps the Heavy ones heavy, and a patch with abstractions', () => {
    const type = name => pd.patches.find(p => p.name === name).compilationType;
    expect(pd.patches.some(p => p.compilationType === 'pdlang')).toBe(true);
    for (const name of [ 'Pd Seed Hypersaw', 'Pd Seed Kick', 'Pd Seed HeavyTest', 'Pd Seed Drone' ]) expect(type(name)).toBe('heavy');
    const kaos = pd.patches.find(p => p.name === 'Pd Seed KaosSeq');
    expect(pd.files[kaos._id].map(f => f.name)).toEqual([ 'kaos.seq_noarray.pd', 'kaos.adsr.pd', 'kaos.count.pd', 'hv.vline.pd' ]);
  });

  it('is owned mostly by the mock OIDC user, and partly by someone else', () => {
    const owners = pd.patches.map(p => p.author.wordpressId);
    expect(owners.filter(o => o === 42).length).toBeGreaterThan(pd.patches.length / 2);
    expect(owners.some(o => o !== 42)).toBe(true);
  });

  it('serves every file byte-identical to the tracked file, with its sha256 as a strong ETag', async () => {
    for (const p of pd.patches) {
      const { status, body } = await api.request('GET', `/patch/?seoName=${encodeURIComponent(p.seoName)}`);
      expect(status, p.name).toBe(200);
      expect(body.result.github).toEqual(pd.files[p._id].map(f => `/api/patch/${p._id}/files/${f.name}`));
      for (const f of pd.files[p._id]) {
        const tracked = fs.readFileSync(f.from);
        const res = await api.request('GET', `/patch/${p._id}/files/${f.name}`);
        expect(res.status, f.name).toBe(200);
        expect(Buffer.from(res.body, 'utf8').equals(tracked), f.name).toBe(true);
        expect(res.headers.get('etag'), f.name).toBe(tag(tracked));
      }
    }
  });

  it('lets the owner save a file unchanged with If-Match (the ETag stays), and not another user', async () => {
    const mine = pd.patches.find(p => p.compilationType === 'pdlang');
    const name = pd.files[mine._id][0].name;
    const bytes = fs.readFileSync(pd.files[mine._id][0].from);
    const put = cookie => api.request('PUT', `/patch/${mine._id}/files/${name}`,
      { body: bytes.toString('utf8'), raw: true, headers: { 'Content-Type': 'text/plain', 'If-Match': tag(bytes) }, cookie });
    expect((await put(other)).status).toBe(401); // the API's answer to a non-owner
    const saved = await put(mock);
    expect(saved.status).toBe(200);
    expect(saved.headers.get('etag')).toBe(tag(bytes));
    expect(fs.readFileSync(path.join(api.uploadsDir, mine._id, name)).equals(bytes)).toBe(true);
  });

  it('rewrites the same files when stored again (idempotent)', () => {
    const first = pd.patches[0];
    fs.writeFileSync(path.join(api.uploadsDir, first._id, 'stray.pd'), 'x');
    expect(pd.storeFiles(api.uploadsDir)).toBe(11);
    expect(fs.readdirSync(path.join(api.uploadsDir, first._id))).toEqual(pd.files[first._id].map(f => f.name));
  });
});
