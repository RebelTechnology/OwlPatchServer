'use strict';
// The Pd seed: the repository's 11 tracked `.pd` files stored as patches, with their files in the API's upload
// storage (UPLOAD_PATH/<patchId>/<name>, served by GET /patch/:id/files/:name with strong ETags), byte for byte.
// This is "the library seed set" of DEL7's round-trip gate (docs/pd-editor-route.md, sections 4 and 5, task T5).
//
// seed.js adds these patches to whichever seed it loads (fixtures or synthetic) and writes their files, unless it
// is given --no-pd. `node check-pd-seed.js <api base>` checks a seeded stack serves every file back identical.
//
// Owners: wp_user_id 42 is "Mock User", whom the mock OIDC provider signs in (deploy/docker-compose.oidc-mock.yml,
// pd-editor's scripts/owlps-local/oidc.mjs), so those patches are editable after a mock sign-in; wp_user_id 43
// stands for someone else (the read-only case). Neither is in a `users` collection, so the author's name is the
// one stored here. Ids are fixed (0x9d....) so that seeding is repeatable and clashes with no other seed.

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
// In the seed job (deploy/docker-compose.dev.yml) /seed is test/seed, /fixtures is test/fixtures and
// /compiler/test/fixtures is compiler/test/fixtures, so these resolve the same way inside and outside it.
const COMPILER_FIXTURES = path.join(REPO, 'compiler', 'test', 'fixtures');
const SYNTHETIC_SOURCES = path.join(__dirname, '..', 'fixtures', 'synthetic', 'sources');

const MOCK_USER = { wordpressId: 42, name: 'Mock User' };
const OTHER_USER = { wordpressId: 43, name: 'Other Mock User' };

const DAY = 24 * 3600 * 1000;
const BASE = Date.UTC(2024, 0, 1);
const hex = n => ('000000000000000000000000' + n.toString(16)).slice(-24);
const seoNameOf = name => name.replace(/[^a-z0-9]+/gi, '_'); // Patch.generateSeoName() in api/lib/patch.js
const urlPath = (id, name) => `/api/patch/${id}/files/${name}`; // api/lib/patch-files.js

const channels = n => ['A', 'B', 'C', 'D', 'E'].slice(0, n).map((c, i) => ({ id: i, name: `Channel-${c}`, io: 'input', type: 'float' }));

// One entry per patch; `files` in `github` order, the main file first. `from` is the tracked file.
const specs = [
  { name: 'Pd Seed Flanger', compilationType: 'pd', author: MOCK_USER, parameters: channels(5),
    files: [ { name: 'flanger.pd', from: path.join(COMPILER_FIXTURES, 'B', 'Flanger', 'flanger.pd') } ] },
  { name: 'Pd Seed Hypersaw', compilationType: 'heavy', author: MOCK_USER, parameters: channels(5),
    files: [ { name: 'owl_hypersaw.pd', from: path.join(COMPILER_FIXTURES, 'B', 'Hypersaw', 'owl_hypersaw.pd') } ] },
  { name: 'Pd Seed Kick', compilationType: 'heavy', author: MOCK_USER, parameters: channels(5),
    files: [ { name: 'Kick.pd', from: path.join(COMPILER_FIXTURES, 'B', 'Kick', 'Kick.pd') } ] },
  { name: 'Pd Seed Template', compilationType: 'pd', author: MOCK_USER, parameters: channels(2),
    files: [ { name: 'template.pd', from: path.join(COMPILER_FIXTURES, 'B', 'Template', 'template.pd') } ] },
  { name: 'Pd Seed KaosSeq', compilationType: 'pd', author: MOCK_USER, parameters: channels(5),
    description: 'Pd seed: kaos.seq with its abstractions, one patch with several files.',
    files: [ 'kaos.seq_noarray.pd', 'kaos.adsr.pd', 'kaos.count.pd', 'hv.vline.pd' ]
      .map(name => ({ name, from: path.join(COMPILER_FIXTURES, 'B', 'KaosSeq', name) })) },
  { name: 'Pd Seed Delay', compilationType: 'pdlang', author: MOCK_USER, parameters: [],
    files: [ { name: 'delay.pd', from: path.join(SYNTHETIC_SOURCES, 'delay.pd') } ] },
  { name: 'Pd Seed HeavyTest', compilationType: 'heavy', author: OTHER_USER, parameters: channels(1),
    files: [ { name: 'HeavyTest.pd', from: path.join(COMPILER_FIXTURES, 'Heavy', 'HeavyTest.pd') } ] },
  { name: 'Pd Seed Drone', compilationType: 'heavy', author: OTHER_USER, parameters: channels(1),
    files: [ { name: 'drone.pd', from: path.join(SYNTHETIC_SOURCES, 'drone.pd') } ] },
];

const patches = specs.map((s, i) => {
  const _id = hex(0x9d0000 + i + 1);
  return {
    _id,
    name: s.name,
    seoName: seoNameOf(s.name),
    compilationType: s.compilationType,
    author: Object.assign({}, s.author),
    description: s.description || `Pd seed: ${s.files[0].name}, a tracked Pd file of OwlPatchServer.`,
    instructions: '',
    parameters: s.parameters,
    inputs: 2,
    outputs: 2,
    soundcloud: [],
    github: s.files.map(f => urlPath(_id, f.name)),
    tags: [ 'Pd seed', s.compilationType ],
    creationTimeUtc: BASE + i * DAY,
    published: true,
    downloadCount: 0,
    starList: [],
  };
});

/** Per patch id, its files: `[{ name, from }]`, in `github` order. */
const files = {};
specs.forEach((s, i) => {
  files[patches[i]._id] = s.files.map(f => Object.assign({}, f));
});

/**
 * Writes every seed file to `<uploadPath>/<patchId>/<name>`, replacing each seed patch's directory (so running it
 * again gives the same state). Resolves to the number of files written.
 */
function storeFiles(uploadPath) {
  if (!uploadPath) throw new Error('UPLOAD_PATH is not set');
  const root = path.resolve(uploadPath);
  fs.mkdirSync(root, { recursive: true, mode: 0o775 });
  let count = 0;
  for (const p of patches) {
    const dir = path.join(root, p._id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { mode: 0o775 });
    for (const f of files[p._id]) {
      fs.writeFileSync(path.join(dir, f.name), fs.readFileSync(f.from), { mode: 0o664 });
      count++;
    }
  }
  return count;
}

/** Fails unless every tracked source file is readable (before anything is written). */
function checkSources() {
  for (const p of patches) {
    for (const f of files[p._id]) {
      if (!fs.existsSync(f.from)) throw new Error(`Pd seed source missing: ${f.from}`);
    }
  }
}

const fileCount = Object.values(files).reduce((n, list) => n + list.length, 0);

module.exports = { patches, files, storeFiles, checkSources, fileCount, MOCK_USER, OTHER_USER };
