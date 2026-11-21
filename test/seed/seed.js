#!/usr/bin/env node
'use strict';
// Loads Mongo with patches shaped like the API's (api/models/patch.js, api/lib/patch.js).
//
//   node seed.js [--dry-run] [--synthetic]
//
// Source: the snapshot in test/fixtures/api/ when patches.json exists there (the list, each
// entry merged with its patch-<seoName>.json when present); otherwise the synthetic seed in
// synthetic.js. --synthetic forces the synthetic seed.
//
// Idempotent: replaces the whole collection, so the count afterwards is the seed's count
// however often it runs. For disposable development databases only.
//
// Environment: MONGO_CONNECTION_STRING and MONGO_COLLECTION (as the API reads them).
// The driver is the API's own (monk); NODE_PATH or API_DIR says where its node_modules is.
// Prints `SEEDED <count> <source>` on success.

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const forceSynthetic = args.includes('--synthetic');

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
  const source = snapshot ? 'fixtures' : 'synthetic';
  const docs = prepare(snapshot || require('./synthetic').patches);
  const ids = new Set(docs.map(d => d._id));
  if (ids.size !== docs.length) throw new Error('duplicate _id in seed');

  // How many patches the anonymous GET /patches list returns: published only (the private-patch policy; a private
  // patch appears in the list only for its own author, who is not signed in here).
  const publishedCount = docs.filter(d => d.published).length;

  if (dryRun) {
    console.log(`SEEDED ${docs.length} ${source} (dry run)`);
    console.log(`PUBLISHED ${publishedCount} ${source} (dry run)`);
    return Promise.resolve();
  }

  const apiDir = process.env.API_DIR || '/api';
  const monk = require(require.resolve('monk', { paths: [apiDir, process.cwd(), __dirname] }));
  const url = process.env.MONGO_CONNECTION_STRING;
  const collection = process.env.MONGO_COLLECTION || 'patches';
  if (!url) throw new Error('MONGO_CONNECTION_STRING is not set');

  const db = monk(url);
  const patches = db.get(collection);
  // _id is stored as an ObjectId, as the API's monk collection does.
  const toStore = docs.map(d => Object.assign({}, d, { _id: monk.id(d._id) }));
  return db.then(() => patches.remove({}))
    .then(() => patches.insert(toStore))
    .then(() => patches.count({}))
    .then(count => {
      if (count !== docs.length) throw new Error(`expected ${docs.length} patches, found ${count}`);
      console.log(`SEEDED ${count} ${source}`);
    })
    .then(() => db.close(), err => db.close().then(() => { throw err; }));
}

Promise.resolve().then(main).catch(err => {
  console.error('seed failed: ' + (err && err.stack || err));
  process.exit(1);
});
