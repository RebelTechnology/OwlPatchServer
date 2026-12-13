// migrate/upgrade-check.js: the indexes it expects are the ones the models create, it tells a patch the API cannot read
// from one it would not save, and it notices when the data is not what was saved before an upgrade.
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

const ENV = { NODE_ENV: 'production', API_PORT: '3000', MONGO_CONNECTION_STRING: 'mongodb://x/owl', MONGO_COLLECTION: 'patches',
  PUBLIC_BASE_URL: 'http://site.invalid', SESSION_SECRET: 'upgrade-check-not-a-secret-0123456789', UPLOAD_PATH: '/nonexistent', C_PATH: '/nonexistent',
  SYSEX_PATH: '/nonexistent', JS_PATH: '/nonexistent' };

const apiDir = path.resolve(import.meta.dirname, '..');
let check;
let Patch;

const patch = (extra = {}) => Object.assign({
  _id: 'a'.repeat(24), name: 'A Patch', seoName: 'A_Patch', published: true, creationTimeUtc: 1500000000000,
  inputs: 2, outputs: 2, author: { wordpressId: 5 }, github: [], tags: [ 'delay' ], starList: [], downloadCount: 3,
  parameters: [], compilationType: 'cpp', description: 'd', instructions: 'i',
}, extra);

const saved = {};
beforeAll(() => {
  Object.keys(ENV).forEach(name => { saved[name] = process.env[name]; process.env[name] = ENV[name]; });
  check = require('../../migrate/upgrade-check.js');
  Patch = require('../lib/patch');
});

afterAll(() => {
  Object.keys(ENV).forEach(name => { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });
});

describe('expectedIndexes', () => {
  it('lists every index the models create at start, from the models themselves', () => {
    const found = check.expectedIndexes(apiDir).map(i => `${i.collection} ${JSON.stringify(i.key)}`);
    expect(found).toEqual(expect.arrayContaining([
      'users {"wpUserId":1}', 'collections {"slug":1}', 'sessions {"sidHash":1}', 'builds {"patchId":1,"platform":1}',
      'devices {"userId":1,"key":1}', 'counters {"key":1}', 'runs {"patchId":1}',
    ]));
  });

  it('matches an index by key, uniqueness and expiry, whatever its name', () => {
    const wanted = { collection: 'users', key: { wpUserId: 1 }, options: { unique: true } };
    expect(check.sameIndex({ name: 'x', key: { wpUserId: 1 }, unique: true }, wanted)).toBe(true);
    expect(check.sameIndex({ name: 'x', key: { wpUserId: 1 } }, wanted)).toBe(false);
    expect(check.sameIndex({ name: 'x', key: { other: 1 }, unique: true }, wanted)).toBe(false);
    const ttl = { collection: 'sessions', key: { lastSeen: 1 }, options: { expireAfterSeconds: 60 } };
    expect(check.sameIndex({ key: { lastSeen: 1 }, expireAfterSeconds: 60 }, ttl)).toBe(true);
    expect(check.sameIndex({ key: { lastSeen: 1 } }, ttl)).toBe(false);
  });
});

describe('readProblems and saveProblem', () => {
  it('accepts a patch with every field the pages read, and one with no author or tags', () => {
    expect(check.readProblems(patch())).toEqual([]);
    const bare = patch(); delete bare.author; delete bare.tags;
    expect(check.readProblems(bare)).toEqual([]);
  });

  it('names the fields that stop the API reading a patch', () => {
    expect(check.readProblems(patch({ seoName: undefined, published: 'yes', github: 'x', creationTimeUtc: '2020' })))
      .toEqual([ 'seoName', 'published', 'creationTimeUtc', 'github' ]);
    expect(check.readProblems(null)).toEqual([ '_id' ]);
  });

  it('tells a patch the validators would not save, without it being unreadable', () => {
    expect(check.saveProblem(patch(), Patch)).toBe(null);
    const crowded = patch({ github: Array.from({ length: 30 }, (_, i) => `/api/patch/${'a'.repeat(24)}/files/f${i}.cpp`) });
    expect(check.readProblems(crowded)).toEqual([]);
    expect(check.saveProblem(crowded, Patch)).toBe('github');
  });
});

describe('gather and report', () => {
  const run = async (docs, indexes = []) => {
    const read = async name => docs[name] || [];
    const found = await check.gather(read, async () => indexes, { Patch, expected: [ { collection: 'runs', key: { patchId: 1 }, options: {} } ], sysexFiles: [ 'A_Patch.syx', 'A_Patch.owl3.syx', 'Gone.syx' ] });
    return found;
  };

  it('counts, finds a missing index and the builds that have no record', async () => {
    const found = await run({ patches: [ patch(), patch({ _id: 'b'.repeat(24), seoName: 'B', published: false }) ], users: [ { wpUserId: 1 } ] });
    expect(found.collections).toMatchObject({ patches: 2, users: 1, builds: 0 });
    expect(found.patches).toMatchObject({ total: 2, published: 1 });
    expect(found.missingIndexes).toEqual([ 'runs {"patchId":1}' ]);
    expect(found.builds).toEqual({ owl2Files: 1, owl2Records: 0, owl2LegacyNoRecord: 1 });
    const { problems } = check.report(found, null);
    expect(problems).toEqual([ expect.stringContaining('missing index') ]);
    expect(check.report(found, null, true).problems).toEqual([]);
  });

  it('passes when the data is as saved, and says what changed when it is not', async () => {
    const docs = { patches: [ patch() ], users: [ { wpUserId: 1, displayName: 'x' } ] };
    const index = [ { key: { patchId: 1 } } ];
    const before = await run(docs, index);
    expect(check.report(await run(docs, index), before).problems).toEqual([]);
    const changed = await run({ patches: [ patch({ name: 'Renamed' }) ], users: docs.users }, index);
    expect(check.report(changed, before).problems).toEqual([ 'the patch documents are not the ones saved before' ]);
    const lost = await run({ patches: [], users: docs.users }, index);
    expect(check.report(lost, before).problems).toEqual(expect.arrayContaining([ 'patches changed: 1 before, 0 now' ]));
  });

  it('never prints a patch name or a user name', async () => {
    const found = await run({ patches: [ patch({ name: 'Secret Name', seoName: 'Secret_Name', starList: [ { userId: 77 } ] }) ], users: [ { wpUserId: 77, displayName: 'Jane Doe' } ] });
    const text = JSON.stringify(check.report(found, null)) + JSON.stringify(found);
    expect(text).not.toMatch(/Secret|Jane/);
  });
});
