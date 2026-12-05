#!/usr/bin/env node
'use strict';
// Loads Mongo with patches shaped like the API's (api/models/patch.js, api/lib/patch.js).
//
//   node seed.js [--dry-run] [--synthetic] [--no-pd]
//
// Source: the snapshot in test/fixtures/api/ when patches.json exists there (the list, each
// entry merged with its patch-<seoName>.json when present); otherwise the synthetic seed in
// synthetic.js. --synthetic forces the synthetic seed. Then the Pd seed (pd-seed.js): the
// repository's tracked .pd files as patches, their files written to UPLOAD_PATH (the API's
// upload storage, which must be the API's own); --no-pd leaves it out.
//
// Idempotent: replaces the whole collection (and the Pd seed patches' file directories), so
// the count afterwards is the seed's count however often it runs. For disposable development
// databases only.
//
// Environment: MONGO_CONNECTION_STRING, MONGO_COLLECTION and UPLOAD_PATH (as the API reads
// them). The driver is the API's own (monk); NODE_PATH or API_DIR says where its node_modules is.
// Prints `SEEDED <count> <source>` on success (`<source>+pd` with the Pd seed), and with the Pd
// seed `PD-SEEDED <patches> patches <files> files`.

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const forceSynthetic = args.includes('--synthetic');
const withPd = !args.includes('--no-pd');

const FIXTURES_API = process.env.FIXTURES_API_DIR ||
  path.join(__dirname, '..', 'fixtures', 'api');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// The API wraps results as { success, result }.
const unwrap = j => (j && typeof j === 'object' && 'result' in j ? j.result : j);

function loadSnapshot() {
  const listFile = path.join(FIXTURES_API, 'patches.json');
  if (forceSynthetic || !fs.existsSync(listFile)) return null;
  const list = unwrap(readJson(listFile));
  if (!Array.isArray(list)) throw new Error(listFile + ' has no result array');
  return list.map(summary => {
    const full = path.join(FIXTURES_API, `patch-${summary.seoName}.json`);
    const detail = fs.existsSync(full) ? unwrap(readJson(full)) : {};
    return Object.assign({}, summary, detail);
  });
}

// What the API adds to a patch on the way out is not stored.
const derived = ['builds', 'sysexUrl', 'jsUrl', 'cUrl', 'sysex', 'js', 'c'];

function prepare(docs) {
  return docs.map(d => {
    const doc = Object.assign({}, d);
    derived.forEach(k => delete doc[k]);
    return doc;
  });
}

function main() {
  const snapshot = loadSnapshot();
  const pd = withPd ? require('./pd-seed') : null;
  const source = (snapshot ? 'fixtures' : 'synthetic') + (pd ? '+pd' : '');
  const docs = prepare((snapshot || require('./synthetic').patches).concat(pd ? pd.patches : []));
  const ids = new Set(docs.map(d => d._id));
  if (ids.size !== docs.length) throw new Error('duplicate _id in seed');

  // How many patches the anonymous GET /patches list returns: published only (the private-patch policy; a private
  // patch appears in the list only for its own author, who is not signed in here).
  const publishedCount = docs.filter(d => d.published).length;

  if (pd) pd.checkSources();
  if (dryRun) {
    console.log(`SEEDED ${docs.length} ${source} (dry run)`);
    console.log(`PUBLISHED ${publishedCount} ${source} (dry run)`);
    if (pd) console.log(`PD-SEEDED ${pd.patches.length} patches ${pd.fileCount} files (dry run)`);
    return Promise.resolve();
  }
  if (pd && !process.env.UPLOAD_PATH) throw new Error('UPLOAD_PATH is not set (the Pd seed writes its files there; --no-pd leaves it out)');

  const apiDir = process.env.API_DIR || '/api';
  const monk = require(require.resolve('monk', { paths: [apiDir, process.cwd(), __dirname] }));
  const url = process.env.MONGO_CONNECTION_STRING;
  const collection = process.env.MONGO_COLLECTION || 'patches';
  if (!url) throw new Error('MONGO_CONNECTION_STRING is not set');

  const db = monk(url);
  const patches = db.get(collection);
  // _id is stored as an ObjectId, as the API's monk collection does.
  const toStore = docs.map(d => Object.assign({}, d, { _id: monk.id(d._id) }));
  // The Pd seed's files first: a patch is never listed without its files.
  const written = pd ? pd.storeFiles(process.env.UPLOAD_PATH) : 0;
  return db.then(() => patches.remove({}))
    .then(() => patches.insert(toStore))
    .then(() => patches.count({}))
    .then(count => {
      if (count !== docs.length) throw new Error(`expected ${docs.length} patches, found ${count}`);
      console.log(`SEEDED ${count} ${source}`);
      if (pd) console.log(`PD-SEEDED ${pd.patches.length} patches ${written} files`);
    })
    .then(() => db.close(), err => db.close().then(() => { throw err; }));
}

Promise.resolve().then(main).catch(err => {
  console.error('seed failed: ' + (err && err.stack || err));
  process.exit(1);
});
