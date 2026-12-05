#!/usr/bin/env node
'use strict';
// Writes the SYNTHETIC fixture set: api/*.json and manifest.json in this directory, from
// the patch table below, with the shapes the live API returns (api/routes/*.js). The sources
// (sources/) and synthetic-gain.js (builds/) are hand-written files, builds/rack-*.min.js are written by
// make-builds.sh (the compiler); this script only lists them.
//
//   node test/fixtures/synthetic/make.js
//
// None of this is live data: every name says "Synthetic" and every file says so in a comment.
// test/fixtures/serve.js serves this set while the real snapshot (test/fixtures/api/) is absent.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DATE = '2026-11-18';
const UPLOADS = 'https://www.rebeltech.org/wp-content/uploads/patch-files/';

const ONE = { name: 'Synthetic Author One', wordpressId: 9001, soundcloud: 'https://soundcloud.com/synthetic-author-one', bandcamp: 'https://synthetic-author-one.bandcamp.com' };
const TWO = { name: 'Synthetic Author Two' };              // a non-WordPress author (name only)
const THREE = { name: 'Synthétique Trois', wordpressId: 9003 };

const float = (id, name) => ({ id, name, io: 'input', type: 'float' });
const button = (id, name) => ({ id, name, io: 'input', type: 'bool' });
const day = d => Date.UTC(2026, 0, d, 12, 0, 0);
const stars = n => Array.from({ length: n }, (_, i) => ({ userId: 8000 + i, timeStamp: day(20) + i }));

// seoName follows api/lib/patch.js generateSeoName(): every run of other characters becomes '_'.
const seo = name => name.replace(/[^a-z0-9]+/gi, '_');

const patches = [
  { _id: '5a0000000000000000000001', name: 'Synthetic Gain', author: ONE, compilationType: 'cpp',
    files: ['SyntheticGainPatch.hpp'], tags: ['Synthetic', 'Gain'], creationTimeUtc: day(10),
    description: 'Synthetic fixture: a gain stage that adds a test tone.', instructions: 'Turn Gain up.',
    parameters: [float(0, 'Gain'), float(1, 'Tone'), button(80, 'Pushbutton')], inputs: 2, outputs: 2,
    downloadCount: 12, starList: stars(3), cycles: 1000000, bytes: 20480,
    builds: { sysex: true, js: 'synthetic-gain.js' } },
  { _id: '5a0000000000000000000002', name: 'Synthetic Faust Tremolo', author: ONE, compilationType: 'faust',
    files: ['tremolo.dsp'], tags: ['Synthetic', 'Modulation'], creationTimeUtc: day(9),
    description: 'Synthetic fixture: a Faust tremolo.', instructions: 'A sets the rate, B the depth.',
    parameters: [float(0, 'Rate'), float(1, 'Depth')], inputs: 1, outputs: 1,
    downloadCount: 3, starList: stars(1), builds: { sysex: true } },
  // Stored in the API's own file storage (github: /api/patch/<id>/files/<name>), as a patch saved through the
  // new API is, so the Pd editor route (/patch/<seoName>/editor) can open it over the fixtures.
  { _id: '5a0000000000000000000003', name: 'Synthetic Pd Delay', author: TWO, compilationType: 'pd', stored: true,
    files: ['delay.pd'], tags: ['Synthetic', 'Delay'], creationTimeUtc: day(8),
    description: 'Synthetic fixture: a Pure Data delay.', instructions: '',
    parameters: [float(0, 'Time')], inputs: 1, outputs: 2, downloadCount: 0, starList: [],
    builds: { js: 'synthetic-delay.js' } },
  { _id: '5a0000000000000000000004', name: 'Synthetic Heavy Drone', author: TWO, compilationType: 'heavy',
    files: ['drone.pd'], tags: ['Synthetic', 'Drone'], creationTimeUtc: day(7),
    description: 'Synthetic fixture: a Pure Data drone compiled with Heavy.', instructions: 'A sets the pitch.',
    parameters: [float(0, 'Channel-A')], inputs: 0, outputs: 2, downloadCount: 1, starList: [],
    builds: { sysex: true, c: true } },
  { _id: '5a0000000000000000000005', name: 'Synthetic Gen Filter', author: THREE, compilationType: 'gen',
    files: ['filter.gendsp'], tags: ['Synthetic', 'Filter'], creationTimeUtc: day(6),
    description: 'Synthetic fixture: a one-pole filter in gen~.', instructions: '',
    parameters: [float(0, 'Cutoff')], inputs: 1, outputs: 1, downloadCount: 0, starList: stars(6) },
  { _id: '5a0000000000000000000006', name: 'Synthetic SOUL Sine', author: THREE, compilationType: 'soul',
    files: ['Sine.soulpatch', 'Sine.soul'], tags: ['Synthetic', 'Oscillator'], creationTimeUtc: day(5),
    description: 'Synthetic fixture: a SOUL sine oscillator.', instructions: '',
    parameters: [float(0, 'Frequency')], inputs: 0, outputs: 1, downloadCount: 0, starList: [] },
  { _id: '5a0000000000000000000007', name: 'Synthetic Maximilian Saw', author: ONE, compilationType: 'maximilian',
    files: ['MaxiSawPatch.hpp'], tags: ['Synthetic', 'Oscillator'], creationTimeUtc: day(4),
    description: 'Synthetic fixture: a Maximilian saw wave.', instructions: '',
    parameters: [], inputs: 0, outputs: 2, downloadCount: 0, starList: [] },
  // A multi-file patch whose name has quotes and a non-ASCII character.
  { _id: '5a0000000000000000000008', name: 'Synthétique "Multi" Chorus', author: THREE, compilationType: 'cpp',
    files: ['ChorusPatch.hpp', 'Chorus.h'], tags: ['Synthetic', 'Modulation'], creationTimeUtc: day(3),
    description: 'Synthetic fixture: a chorus in two files.', instructions: 'A sets the rate, B the depth.',
    parameters: [float(0, 'Rate'), float(1, 'Depth')], inputs: 1, outputs: 2, downloadCount: 2, starList: [] },
  // Private: in the list response, but never shown in the public lists.
  { _id: '5a0000000000000000000009', name: 'Synthetic Private Draft', author: ONE, compilationType: 'cpp',
    files: ['SyntheticGainPatch.hpp'], tags: ['Synthetic', 'Private'], creationTimeUtc: day(11), published: false,
    description: 'Synthetic fixture: a private patch.', instructions: '',
    parameters: [float(0, 'Gain')], inputs: 1, outputs: 1, downloadCount: 0, starList: [] },
  // Real web builds, compiled by make-builds.sh (owl-gen-patches docs/rack-library.md D193): the Rack page's
  // checks play them in the rack's worklet. A web build only (no SysEx), so the smoke's choices do not change.
  { _id: '5a000000000000000000000a', name: 'Synthetic Rack Gain', author: TWO, compilationType: 'cpp',
    files: ['SyntheticRackGainPatch.hpp'], tags: ['Synthetic', 'Rack'], creationTimeUtc: day(2),
    description: 'Synthetic fixture: a gain stage, with a real web build.', instructions: 'A sets the gain.',
    parameters: [float(0, 'Gain')], inputs: 2, outputs: 2, downloadCount: 0, starList: [],
    builds: { js: 'rack-gain.min.js' } },
  { _id: '5a000000000000000000000b', name: 'Synthetic Rack Button', author: TWO, compilationType: 'cpp',
    files: ['SyntheticRackButtonPatch.hpp'], tags: ['Synthetic', 'Rack'], creationTimeUtc: day(1),
    description: 'Synthetic fixture: a tone, loud while button A is held, with a real web build.',
    instructions: 'A sets the pitch; hold button A.',
    parameters: [float(0, 'Pitch'), button(80, 'Tone'), { id: 80, name: 'Gate', io: 'output', type: 'bool' }],
    inputs: 2, outputs: 2, downloadCount: 0, starList: [], builds: { js: 'rack-button.min.js' } },
];

for (const p of patches) {
  p.seoName = seo(p.name);
  if (p.published === undefined) p.published = true;
}

// The list's fields: api/models/patch.js summaryFields, sorted by lower-case name.
const summary = p => ({
  _id: p._id, name: p.name, author: p.author, tags: p.tags, seoName: p.seoName,
  creationTimeUtc: p.creationTimeUtc, published: p.published, description: p.description,
  downloadCount: p.downloadCount, starList: p.starList,
});

// A source's `github` entry: the API's stored-file path (api/lib/patch-files.js) for a stored patch, else the
// legacy WordPress upload URL.
const sourceUrl = (p, f) => (p.stored ? `/api/patch/${p._id}/files/${f}` : UPLOADS + p._id + '/' + f);

// The strong ETag the API gives a stored file: the sha256 of its bytes (api/lib/patch-files.js etagOf).
const etagOf = file => `"${crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, 'sources', file))).digest('hex')}"`;

// GET /api/patch/?seoName=: the whole document plus the build info (api/lib/patch-build.js).
const detail = p => {
  const d = {
    _id: p._id, name: p.name, seoName: p.seoName, author: p.author, description: p.description,
    instructions: p.instructions, parameters: p.parameters, inputs: p.inputs, outputs: p.outputs,
    soundcloud: [], github: p.files.map(f => sourceUrl(p, f)), tags: p.tags,
    compilationType: p.compilationType, published: p.published, creationTimeUtc: p.creationTimeUtc,
    downloadCount: p.downloadCount, starList: p.starList,
  };
  if (p.cycles) d.cycles = p.cycles;
  if (p.bytes) d.bytes = p.bytes;
  const b = p.builds || {};
  const built = new Date(p.creationTimeUtc + 3600 * 1000).toISOString();
  Object.assign(d, { sysExAvailable: !!b.sysex, jsAvailable: !!b.js, cAvailable: !!b.c });
  if (b.sysex) d.sysExLastUpdated = built;
  if (b.js) d.jsLastUpdated = built;
  if (b.c) d.cLastUpdated = built;
  return d;
};

const lower = s => s.toLowerCase();
const byName = (a, b) => (lower(a) < lower(b) ? -1 : lower(a) > lower(b) ? 1 : 0);
const pub = patches.filter(p => p.published);

const entries = [];
const write = (file, data, request, kind, extra = {}) => {
  fs.mkdirSync(path.dirname(path.join(DIR, file)), { recursive: true });
  fs.writeFileSync(path.join(DIR, file), JSON.stringify(data, null, 1) + '\n');
  entries.push({ request, file, status: extra.status || 200, kind: 'synthetic ' + kind, fetchedAt: DATE, ...extra });
};

const list = patches.slice().sort((a, b) => byName(a.name, b.name)).map(summary);
write('api/patches.json', { count: list.length, result: list, success: true }, '/api/patches/', 'patch list');

for (const a of [ONE, TWO, THREE]) {
  const sub = list.filter(p => p.author.name === a.name);
  write(`api/patches-by-author-${seo(a.name).toLowerCase()}.json`, { count: sub.length, result: sub, success: true },
    '/api/patches/?author.name=' + encodeURIComponent(a.name), 'patch list by author');
}

const authors = [];
for (const p of pub) if (!authors.some(a => a.name === p.author.name)) authors.push(p.author);
authors.sort((a, b) => byName(a.name, b.name));
write('api/authors.json', { success: true, count: authors.length, result: authors }, '/api/authors/', 'authors list');

const tags = Array.from(new Set(pub.flatMap(p => p.tags))).sort(byName);
write('api/tags.json', { success: true, count: tags.length, result: tags }, '/api/tags/', 'tags list');

for (const p of patches) {
  write(`api/patch-${p.seoName.toLowerCase()}.json`, { success: true, result: detail(p) },
    '/api/patch/?seoName=' + encodeURIComponent(p.seoName), 'patch detail, ' + p.compilationType);
  // GET /api/patch/:id, which the editor's host (host-owlps storage.open) reads; the same document.
  if (p.stored) {
    entries.push({ request: '/api/patch/' + p._id, file: `api/patch-${p.seoName.toLowerCase()}.json`, status: 200,
      kind: 'synthetic patch detail by id, ' + p.compilationType, fetchedAt: DATE });
  }
}
write('api/patch-not-found.json', { message: 'Patch not found.', status: 404 },
  '/api/patch/?seoName=no-such-patch-fixture', 'patch detail, not found', { status: 404 });

for (const p of patches) {
  for (const f of p.files) {
    if (p.stored) {
      // GET /api/patch/:id/files/:name (api/routes/patch.js): plain text with the strong ETag of the bytes.
      entries.push({ request: sourceUrl(p, f), file: 'sources/' + f, status: 200, kind: 'synthetic stored patch file',
        fetchedAt: DATE, contentType: 'text/plain; charset=utf-8', etag: etagOf(f) });
      continue;
    }
    entries.push({ request: '/wp-content/uploads/patch-files/' + p._id + '/' + f, file: 'sources/' + f, status: 200,
      kind: 'synthetic patch source', fetchedAt: DATE, contentType: 'text/plain; charset=utf-8' });
  }
  if (p.builds && p.builds.js) {
    entries.push({ request: '/api/builds/' + p._id + '?format=js&download=0', file: 'builds/' + p.builds.js,
      status: 200, kind: 'synthetic web build', fetchedAt: DATE, contentType: 'application/javascript; charset=utf-8' });
  }
}

for (const f of fs.readdirSync(path.join(DIR, 'sources'))) {
  if (!entries.some(e => e.file === 'sources/' + f)) throw new Error('sources/' + f + ' is not used by any patch');
}

entries.sort((a, b) => a.request.localeCompare(b.request));
const manifest = {
  synthetic: true,
  note: 'SYNTHETIC fixtures, not live data. Written by make.js; served by ../serve.js while the real snapshot is absent.',
  entries,
};
fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.error(`synthetic fixtures: ${patches.length} patches (${pub.length} public), ${entries.length} manifest entries`);
