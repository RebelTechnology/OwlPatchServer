'use strict';

// The migration on the synthetic dump: what it plans, what it writes, and that a second run changes nothing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const source = require('../lib/source');
const plan = require('../lib/plan');
const store = require('../lib/store');
const apply = require('../lib/apply');
const urls = require('../lib/urls');
const old = require('../lib/old-api');
const { ObjectId, equal } = require('../lib/values');

const ROOT = path.join(__dirname, '..', 'fixtures', 'synthetic');
const CLI = path.join(__dirname, '..', 'migrate.js');
const id = n => `5a1b2c3d4e5f6071829300${n.toString(16).padStart(2, '0')}`;

const synthetic = () => source.load(ROOT);
const patchOf = (p, n) => p.patches.find(x => x.id === id(n));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'opl-migrate-'));
const targetIn = dir => ({
  store: store.memory(),
  dirs: { uploads: path.join(dir, 'patch-files'), sysex: path.join(dir, 'build'), js: path.join(dir, 'build-js'), c: path.join(dir, 'build-c') },
});

test('source URLs: every form the old site stored, and what is kept', () => {
  const hex = id(1);
  assert.deepStrictEqual(urls.classify(`https://www.rebeltech.org/wp-content/uploads/patch-files/${hex}/GainPatch.hpp`),
    { kind: 'upload', host: 'www.rebeltech.org', dir: hex, name: 'GainPatch.hpp' });
  assert.deepStrictEqual(urls.classify('http://hoxtonowl.localhost:8000/wp-content/uploads/patch-files/tmp55f9a1bd53df71.81542285/Chorus2Patch.hpp'),
    { kind: 'upload', host: 'hoxtonowl.localhost:8000', dir: 'tmp55f9a1bd53df71.81542285', name: 'Chorus2Patch.hpp' });
  assert.strictEqual(urls.classify(`https://www.rebeltech.org/wp-content/uploads/patch-files/${hex}/My Reverb (v2).soul`).name, 'My Reverb (v2).soul');
  assert.strictEqual(urls.classify(`https://www.rebeltech.org/wp-content/uploads/patch-files/${hex}/A%20b%C3%A4.h`).name, 'A bä.h');
  assert.strictEqual(urls.classify(`https://www.rebeltech.org/wp-content/uploads/patch-files/${hex}/100%.h`).name, '100%.h');
  assert.strictEqual(urls.classify(`/wp-content/uploads/patch-files/${hex}/X.h?ver=2`).name, 'X.h');
  assert.deepStrictEqual(urls.classify(`/api/patch/${hex}/files/X.h`), { kind: 'api', dir: hex, name: 'X.h' });
  assert.strictEqual(urls.classify(`https://www.rebeltech.org/api/patch/${hex}/files/X.h`).kind, 'api');
  assert.strictEqual(urls.classify('https://github.com/a/b/blob/master/x/Y.hpp').kind, 'github');
  assert.strictEqual(urls.classify('https://www.github.com/a/b/blob/master/Y.hpp').kind, 'github');
  assert.strictEqual(urls.classify('https://raw.githubusercontent.com/a/b/master/Y.hpp').kind, 'other');
  assert.strictEqual(urls.classify(`https://www.rebeltech.org/wp-content/uploads/patch-files/${hex}/sub/X.h`).kind, 'other');
  assert.strictEqual(urls.classify(42).kind, 'other');
});

test('file names are reduced as the API reduces them (api/lib/patch-files.js)', t => {
  const cases = [ 'GainPatch.hpp', 'My Reverb (v2).soul', '.hidden.h', 'ä.h', '..', 'a/b.h', 'x'.repeat(250) + '.h' ];
  assert.deepStrictEqual(cases.slice(0, 5).map(urls.sanitizeName), [ 'GainPatch.hpp', 'My_Reverb__v2_.soul', '_hidden.h', '_.h', null ]);
  let api;
  try {
    Object.assign(process.env, { NODE_ENV: 'staging', API_PORT: '3000', MONGO_CONNECTION_STRING: 'mongodb://x/y', MONGO_COLLECTION: 'patches',
      PUBLIC_BASE_URL: 'http://x', SESSION_SECRET: 's'.repeat(32), UPLOAD_PATH: '/nonexistent', C_PATH: '/x', SYSEX_PATH: '/x', JS_PATH: '/x' });
    api = require('../../api/lib/patch-files');
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') {
      throw e;
    }
    t.skip(`api/node_modules not installed (${e.message.split('\n')[0]}); compared with fixed cases only`);
    return;
  }
  cases.forEach(name => assert.strictEqual(urls.sanitizeName(name), api.sanitizeName(name), name));
});

test('the plan: upload URLs rewritten to the API, files found where the live site had them', () => {
  const p = plan.make(synthetic());
  assert.strictEqual(p.patches.length, 10);
  assert.deepStrictEqual(patchOf(p, 1).doc.github, [ `/api/patch/${id(1)}/files/GainPatch.hpp`, `/api/patch/${id(1)}/files/GainCurve.h` ]);
  // Still in the plugin's tmp- directory.
  assert.deepStrictEqual(patchOf(p, 2).doc.github, [ `/api/patch/${id(2)}/files/FaustTest.dsp` ]);
  assert.ok(p.files.some(f => f.patchId === id(2) && f.from.endsWith(path.join('tmp-0a1b2c3d4e', 'FaustTest.dsp'))));
  // The URL names a tmp- directory that is gone; the file is in the patch's own.
  assert.ok(p.files.some(f => f.patchId === id(5) && f.from.endsWith(path.join(id(5), 'Echo.gendsp'))));
  // Names reduced; two that reduce alike kept apart.
  assert.deepStrictEqual(patchOf(p, 6).doc.github.map(u => u.split('/').pop()), [ 'My_Reverb__v2_.soul', 'Reverb_Tail.soul', 'Reverb_Tail_2.soul' ]);
  assert.ok(p.files.some(f => f.rel === path.join(id(6), 'Reverb_Tail.soul') && f.from.endsWith('Reverb Tail.soul')));
  assert.ok(p.files.some(f => f.rel === path.join(id(6), 'Reverb_Tail_2.soul') && f.from.endsWith('Reverb_Tail.soul')));
  // GitHub first, the upload listed twice maps to one file, an unknown URL kept.
  assert.deepStrictEqual(patchOf(p, 10).doc.github, [
    'https://github.com/pingdynasty/OwlPatches/blob/master/ZetaHelpers.h',
    `/api/patch/${id(10)}/files/Main_File.CPP`,
    `/api/patch/${id(10)}/files/Main_File.CPP`,
    'https://example.com/zeta/Extra.hpp',
  ]);
  assert.ok(p.warnings.some(w => w.includes('https://example.com/zeta/Extra.hpp')));
  // A file the live site no longer has: rewritten, reported, not copied.
  assert.deepStrictEqual(patchOf(p, 8).doc.github, [ `/api/patch/${id(8)}/files/Chorus2Patch.hpp` ]);
  assert.ok(p.warnings.some(w => w.includes('Chorus2Patch.hpp') && w.includes('not in patch-files')));
  assert.ok(!p.files.some(f => f.patchId === id(8)));
  // GitHub-only patches unchanged.
  assert.ok(equal(patchOf(p, 3).doc, patchOf(p, 3).original));
  assert.ok(equal(patchOf(p, 7).doc, patchOf(p, 7).original));
});

test('the plan: one star per user (the earliest), string ids made numbers, stars without a user dropped', () => {
  const p = plan.make(synthetic());
  assert.deepStrictEqual(patchOf(p, 1).doc.starList.map(s => [ s.userId, s.timeStamp - Date.UTC(2019, 4, 1) ]),
    [ [ 9, 9 * 86400000 ], [ 7, 12 * 86400000 ] ]);
  assert.deepStrictEqual(patchOf(p, 6).doc.starList.map(s => s.userId), [ 12, 7 ]);
  assert.strictEqual(patchOf(p, 2).doc.starList.length, 1);
  assert.strictEqual(patchOf(p, 8).doc.author.wordpressId, 9);
  assert.strictEqual(patchOf(p, 9).doc.starList, undefined); // absent stays absent
  assert.deepStrictEqual(old.stars(patchOf(p, 1).original), new Map([ [ 9, patchOf(p, 1).doc.starList[0].timeStamp ], [ 7, patchOf(p, 1).doc.starList[1].timeStamp ] ]));
});

test('the plan: users for authors and starrers that WordPress knows; builds and orphans', () => {
  const p = plan.make(synthetic());
  assert.deepStrictEqual(p.users, [ { wpUserId: 7, displayName: 'Martin Klang' }, { wpUserId: 9, displayName: 'Ada Lovelace' }, { wpUserId: 12, displayName: 'Grace Hopper' } ]);
  assert.ok(p.warnings.some(w => w.includes('author id(s) not in the WordPress users file') && w.endsWith(': 11')));
  assert.deepStrictEqual(p.builds.map(b => `${b.area}/${b.rel}`).sort(), [
    `c/${path.join(id(4), 'Heavy_Bells.zip')}`, 'js/Gain.min.js', 'js/Heavy_Bells.min.js',
    'sysex/FaustTest.syx', 'sysex/Gain.syx', 'sysex/Heavy_Bells.syx', 'sysex/Pd_Drone.syx',
  ]);
  assert.deepStrictEqual(p.orphans.builds, [ path.join('sysex', 'Deleted_Patch.syx') ]);
  assert.deepStrictEqual(p.orphans.uploads, [ path.join('5a1b2c3d4e5f6071829300ee', 'Old.hpp') ]);
});

test('apply writes everything once; a second run changes nothing; a dry run writes nothing', async () => {
  const dir = tmp();
  try {
    const p = plan.make(synthetic());
    const target = targetIn(dir);
    const dry = await apply.run(p, target, {});
    assert.strictEqual(dry.changes.length, 28);
    assert.strictEqual(target.store.patches.size, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'patch-files')));

    const first = await apply.run(p, target, { apply: true });
    assert.strictEqual(first.changes.length, 28);
    assert.strictEqual(target.store.patches.size, 10);
    assert.strictEqual(target.store.users.size, 3);
    const gain = path.join(dir, 'patch-files', id(1), 'GainPatch.hpp');
    assert.ok(fs.readFileSync(gain).equals(fs.readFileSync(path.join(ROOT, 'patch-files', id(1), 'GainPatch.hpp'))));
    // utimes takes the time as fractional seconds, so the copy's mtime can be a millisecond off the source's.
    const mtimeDiff = fs.statSync(path.join(dir, 'build', 'Gain.syx')).mtimeMs - fs.statSync(path.join(ROOT, 'sysex', 'Gain.syx')).mtimeMs;
    assert.ok(Math.abs(mtimeDiff) < 2, `build mtime kept (off by ${mtimeDiff} ms)`);
    assert.ok(fs.existsSync(path.join(dir, 'build-c', id(4), 'Heavy_Bells.zip')));
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'patch-files', id(6))).sort(), [ 'My_Reverb__v2_.soul', 'Reverb_Tail.soul', 'Reverb_Tail_2.soul' ]);
    const user = target.store.users.get(7);
    assert.deepStrictEqual([ user.displayName, user.isAdmin, user.identities ], [ 'Martin Klang', false, [] ]);
    assert.ok(target.store.patches.get(id(1))._id instanceof ObjectId);

    const second = await apply.run(plan.make(synthetic()), target, { apply: true });
    assert.deepStrictEqual(second.changes, []);
    assert.strictEqual(second.kept, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('apply puts back what changed since, and leaves alone what is not the migration\'s', async () => {
  const dir = tmp();
  try {
    const p = plan.make(synthetic());
    const target = targetIn(dir);
    await apply.run(p, target, { apply: true });
    // A file and a patch changed, a user signed in (their name now comes from the claims), a new patch.
    fs.writeFileSync(path.join(dir, 'patch-files', id(1), 'GainCurve.h'), 'changed');
    target.store.patches.get(id(1)).github = [];
    target.store.users.get(9).identities = [ { provider: 'wordpress', subject: '9' } ];
    target.store.users.get(9).displayName = 'Ada L.';
    target.store.users.get(12).displayName = 'Stale';
    target.store.patches.set(id(0x77), { _id: new ObjectId(id(0x77)), name: 'New' });
    const again = await apply.run(p, target, { apply: true });
    assert.deepStrictEqual(again.changes.map(c => `${c.type} ${c.action}`).sort(), [ 'file replace', 'patch replace', 'user update' ]);
    assert.ok(again.changes.find(c => c.type === 'patch').what.includes('[differs in: github]'));
    assert.strictEqual(target.store.users.get(9).displayName, 'Ada L.');
    assert.strictEqual(target.store.users.get(12).displayName, 'Grace Hopper');
    assert.strictEqual(again.kept, 1);
    assert.ok(fs.readFileSync(path.join(dir, 'patch-files', id(1), 'GainCurve.h')).equals(fs.readFileSync(path.join(ROOT, 'patch-files', id(1), 'GainCurve.h'))));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('old API semantics on the synthetic dump: lists, authors, tags', () => {
  const docs = synthetic().docs;
  const users = synthetic().users;
  // Published only, sorted by MongoDB's $toLower: "gen~", "maxi" before "Zeta", and "Ä" (UTF-8 0xC3) last.
  assert.deepStrictEqual(old.list(docs).map(d => d.name), [ 'alpha', 'FaustTest', 'Gain', 'gen~ Echo', 'Heavy Bells', 'maxi Sine', 'Zeta Mixed', 'Ärger Reverb' ].sort(old.mongoCompare));
  assert.strictEqual(old.list(docs).map(d => d.name).pop(), 'Ärger Reverb');
  assert.deepStrictEqual(old.list(docs, { 'author.wordpressId': '9' }).map(d => d.name).sort(), [ 'FaustTest', 'Heavy Bells', 'alpha' ].sort());
  assert.deepStrictEqual(old.list(docs, { 'author.name': 'OWL API' }).map(d => d.name), [ 'maxi Sine' ]);
  assert.deepStrictEqual(old.authors(docs, users), [ { name: 'Ada Lovelace', wordpressId: 9 }, { name: 'Martin Klang', wordpressId: 7 }, { name: 'OWL API' } ]);
  assert.deepStrictEqual(old.authors(docs, users, false).length, 3);
  assert.deepStrictEqual(old.tags(docs), [ 'delay', 'faust', 'Gain', 'reverb', 'Synth', 'synth', 'utility', 'Zeta' ]);
  assert.ok(old.tags(docs, false).includes('drone'));
  assert.strictEqual(old.authorName(docs.find(d => d.name === 'alpha'), users), 'Ada Lovelace');
  assert.strictEqual(old.authorName(docs.find(d => d.name === 'gen~ Echo'), users), undefined);
});

test('the command line: a dry run on the synthetic dump, JSON and BSON, and its refusals', () => {
  const run = args => spawnSync(process.execPath, [ CLI ].concat(args), { encoding: 'utf8', env: Object.assign({}, process.env, { MONGO_CONNECTION_STRING: '' }) });
  const json = run([ '--source', ROOT, '--no-mongo' ]);
  assert.strictEqual(json.status, 0, json.stderr);
  assert.match(json.stdout, /DRY RUN: nothing is written/);
  assert.match(json.stdout, /^would insert patch 5a1b2c3d4e5f607182930001 Gain/m);
  assert.match(json.stdout, /^SUMMARY mode=dry-run changes=28 patch=10 user=3 file=8 build=7 warnings=3 kept=0 /m);
  const bson = run([ '--source', ROOT, '--dump', path.join(ROOT, '..', 'patches.bson'), '--no-mongo', '--quiet' ]);
  assert.strictEqual(bson.status, 0, bson.stderr);
  assert.ok(!/^would /m.test(bson.stdout));
  assert.match(bson.stdout, /^SUMMARY mode=dry-run changes=28 /m);
  assert.strictEqual(run([ '--source', ROOT ]).status, 2); // no database named
  assert.strictEqual(run([ '--source', ROOT, '--no-mongo', '--apply' ]).status, 2);
  assert.strictEqual(run([ '--source', ROOT, '--bogus' ]).status, 2);
  const missing = run([ '--source', path.join(ROOT, 'nothing'), '--no-mongo' ]);
  assert.strictEqual(missing.status, 1);
  assert.match(missing.stderr, /not found/);
});

test('the fixtures are what make-synthetic.js writes', () => {
  const dir = tmp();
  try {
    // Regenerate into a copy of this directory and compare file by file.
    const copy = path.join(dir, 'migrate');
    fs.cpSync(path.join(__dirname, '..'), copy, { recursive: true });
    fs.mkdirSync(path.join(dir, 'compiler', 'test'), { recursive: true });
    fs.cpSync(path.join(__dirname, '..', '..', 'compiler', 'test', 'fixtures'), path.join(dir, 'compiler', 'test', 'fixtures'), { recursive: true });
    execFileSync(process.execPath, [ path.join(copy, 'fixtures', 'make-synthetic.js') ]);
    const list = d => source.walk(d).map(f => path.relative(d, f)).sort();
    const want = path.join(__dirname, '..', 'fixtures', 'synthetic');
    const got = path.join(copy, 'fixtures', 'synthetic');
    assert.deepStrictEqual(list(got), list(want));
    list(want).forEach(rel => assert.ok(fs.readFileSync(path.join(got, rel)).equals(fs.readFileSync(path.join(want, rel))), rel));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
