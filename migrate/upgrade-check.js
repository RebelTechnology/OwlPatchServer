#!/usr/bin/env node
'use strict';

/**
 * Checks a database against what the API in this checkout expects, and that an upgrade left the data alone.
 * Read only. Prints counts and field names, never the content of a patch or a user. See docs/upgrade.md.
 *
 *   node migrate/upgrade-check.js [--save FILE] [--compare FILE] [--mongo URL] [--collection NAME] [--sysex DIR]
 *
 *   --save FILE      write the counts and the digests of the data to FILE (before an upgrade, when the new indexes
 *                    are not there yet)
 *   --compare FILE   check the data against a FILE written by --save (after it): the patches and the users must be
 *                    exactly what they were, and nothing may be missing
 *   --mongo URL      the database [MONGO_CONNECTION_STRING]
 *   --collection N   the patches collection [MONGO_COLLECTION, else patches]
 *   --sysex DIR      the directory of the OWL2 SysEx builds [SYSEX_PATH]: counts the builds that have no build record
 *
 * What it checks:
 *   - every index the API creates at start (the models' own `ensureIndexes`) exists, with the same options;
 *   - every patch is readable by the API: the fields every page and list reads are there and have their type;
 *   - how many patches the API would refuse to save as they are (its field validators, as a PUT applies them),
 *     by field; this is reported, not an error: an old patch may predate a rule, and reading it still works;
 *   - the build records, and the SysEx builds with no record (they are read as OWL2 builds, nothing to convert).
 *
 * Run in the API container, where the defaults are the API's own settings and its code and driver are at /api:
 *   docker compose ... run --rm --no-deps -T -v "$PWD/migrate:/migrate:ro" api node /migrate/upgrade-check.js
 *
 * Last line: `RESULT ok` (exit 0) or `RESULT FAILED` (exit 1; 2 on a usage error).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const COLLECTIONS = [ 'patches', 'users', 'builds', 'collections', 'counters', 'devices', 'runs' ];

const apiDir = () => [ process.env.API_DIR, path.join(__dirname, '..', 'api'), '/api' ]
  .filter(Boolean).find(dir => fs.existsSync(path.join(dir, 'lib', 'patch.js')));

/** The indexes the API creates at start, as the models declare them: [{ collection, key, options }]. */
const expectedIndexes = dir => {
  const found = [];
  const db = {
    get: collection => ({
      index: (key, options = {}) => { found.push({ collection, key, options }); return Promise.resolve(); },
    }),
  };
  const models = [ 'user', 'collection', 'session', 'build', 'device', 'counter', 'run' ];
  models.forEach(name => require(path.join(dir, 'models', name)).ensureIndexes(db));
  return found;
};

/** The same index, as MongoDB lists it? Name aside: the key, uniqueness and expiry. */
const sameIndex = (actual, wanted) =>
  JSON.stringify(actual.key) === JSON.stringify(wanted.key) &&
  !!actual.unique === !!wanted.options.unique &&
  actual.expireAfterSeconds === wanted.options.expireAfterSeconds;

/**
 * What a patch must have for the API to list and show it. Returns the names of the fields that are wrong.
 * `author` and `tags` are optional: the API handles a patch without them.
 */
const readProblems = doc => {
  const bad = [];
  if (!doc || typeof doc !== 'object' || !doc._id) {
    return [ '_id' ];
  }
  if (typeof doc.name !== 'string' || !doc.name) bad.push('name');
  if (typeof doc.seoName !== 'string' || !doc.seoName) bad.push('seoName');
  if (typeof doc.published !== 'boolean') bad.push('published');
  if (!Number.isInteger(doc.creationTimeUtc)) bad.push('creationTimeUtc');
  [ 'github', 'tags', 'starList', 'parameters' ].forEach(field => {
    if (doc[field] !== undefined && !Array.isArray(doc[field])) bad.push(field);
  });
  if (doc.downloadCount !== undefined && !Number.isInteger(doc.downloadCount)) bad.push('downloadCount');
  if (doc.author !== undefined && (doc.author === null || typeof doc.author !== 'object')) bad.push('author');
  return bad;
};

/** The field the API's validators refuse in a patch as it is stored, or null when it would save. */
const saveProblem = (doc, Patch) => {
  const patch = Object.assign(new Patch(), JSON.parse(JSON.stringify(doc)));
  delete patch._id;
  try {
    patch.sanitize();
    patch.validate();
    return null;
  } catch (err) {
    return err.field || 'patch';
  }
};

const digest = docs => {
  const hash = crypto.createHash('sha256');
  docs.map(doc => JSON.stringify(doc)).sort().forEach(text => hash.update(text).update('\n'));
  return hash.digest('hex');
};

/**
 * Everything read from the database, as plain data. `read(collection)` gives its documents, `indexes(collection)` its
 * indexes (an empty list for a collection that does not exist).
 */
const gather = async (read, indexes, { Patch, expected, sysexFiles }) => {
  const result = { collections: {}, missingIndexes: [], patches: {}, builds: {} };
  const docs = {};
  for (const name of COLLECTIONS) {
    docs[name] = await read(name);
    result.collections[name] = docs[name].length;
  }
  for (const wanted of expected) {
    const actual = await indexes(wanted.collection);
    if (!actual.some(index => sameIndex(index, wanted))) {
      result.missingIndexes.push(`${wanted.collection} ${JSON.stringify(wanted.key)}`);
    }
  }

  const unreadable = {};
  const unsaveable = {};
  let published = 0;
  let stars = 0;
  let downloads = 0;
  docs.patches.forEach(doc => {
    readProblems(doc).forEach(field => { unreadable[field] = (unreadable[field] || 0) + 1; });
    const problem = Patch && saveProblem(doc, Patch);
    if (problem) {
      unsaveable[problem] = (unsaveable[problem] || 0) + 1;
    }
    published += doc.published === true ? 1 : 0;
    stars += Array.isArray(doc.starList) ? doc.starList.length : 0;
    downloads += Number.isInteger(doc.downloadCount) ? doc.downloadCount : 0;
  });
  Object.assign(result.patches, { total: docs.patches.length, published, stars, downloads, unreadable, unsaveable });
  result.digests = { patches: digest(docs.patches), users: digest(docs.users) };

  const records = new Set(docs.builds.filter(doc => doc.platform === 'OWL2' && doc.build).map(doc => String(doc.patchId)));
  if (sysexFiles) {
    const bySeoName = new Map(docs.patches.map(doc => [ doc.seoName, String(doc._id) ]));
    const files = sysexFiles.filter(name => /\.syx$/.test(name) && !/\.owl\d+\.syx$/i.test(name))
      .map(name => name.replace(/\.syx$/, '')).filter(seoName => bySeoName.has(seoName));
    result.builds = {
      owl2Files: files.length,
      owl2Records: docs.builds.filter(doc => doc.platform === 'OWL2').length,
      owl2LegacyNoRecord: files.filter(seoName => !records.has(bySeoName.get(seoName))).length,
    };
  }
  return result;
};

/** The lines to print, the problems found, and whether `--compare` found a difference. */
const report = (found, saved, before = false) => {
  const lines = [];
  const problems = [];
  const counts = found.collections;
  lines.push(`collections ${COLLECTIONS.map(name => `${name}=${counts[name]}`).join(' ')}`);
  const p = found.patches;
  lines.push(`patches total=${p.total} published=${p.published} stars=${p.stars} downloads=${p.downloads}`);
  if (found.missingIndexes.length && before) {
    lines.push(`note: the indexes the new API creates at start are not there yet (${found.missingIndexes.length}), as expected before the upgrade`);
  } else if (found.missingIndexes.length) {
    problems.push(`missing index: ${found.missingIndexes.join('; ')}`);
  } else {
    lines.push('indexes ok');
  }
  const unreadable = Object.keys(p.unreadable);
  if (unreadable.length) {
    problems.push(`patches the API cannot read: ${unreadable.map(field => `${field}=${p.unreadable[field]}`).join(' ')}`);
  } else {
    lines.push('every patch is readable');
  }
  const unsaveable = Object.keys(p.unsaveable);
  lines.push(unsaveable.length
    ? `note: patches the API would not save as they are, by field: ${unsaveable.map(field => `${field}=${p.unsaveable[field]}`).join(' ')}`
    : 'every patch would save as it is');
  if (found.builds.owl2Files !== undefined) {
    lines.push(`builds owl2-files=${found.builds.owl2Files} owl2-records=${found.builds.owl2Records} ` +
      `owl2-files-without-record=${found.builds.owl2LegacyNoRecord} (read as OWL2 builds made by the old compiler image)`);
  }
  if (saved) {
    const same = (name, a, b) => {
      if (a !== b) problems.push(`${name} changed: ${b} before, ${a} now`);
    };
    same('patches', p.total, saved.patches.total);
    same('published patches', p.published, saved.patches.published);
    same('stars', p.stars, saved.patches.stars);
    same('users', counts.users, saved.collections.users);
    if (found.digests.patches !== saved.digests.patches) problems.push('the patch documents are not the ones saved before');
    if (found.digests.users !== saved.digests.users) problems.push('the user documents are not the ones saved before');
    if (!problems.length) {
      lines.push('the patches and users are exactly as saved before the upgrade');
    }
  }
  return { lines, problems };
};

const parseArgs = argv => {
  const opts = {};
  const valued = [ 'save', 'compare', 'mongo', 'collection', 'sysex' ];
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !valued.includes(name) || i + 1 >= argv.length) {
      return { error: `unknown or incomplete argument ${argv[i]}` };
    }
    opts[name] = argv[++i];
  }
  return opts;
};

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    process.stderr.write(`upgrade-check: ${opts.error}\nusage: node migrate/upgrade-check.js [--save FILE] [--compare FILE] [--mongo URL] [--collection NAME] [--sysex DIR]\n`);
    return 2;
  }
  const dir = apiDir();
  const url = opts.mongo || process.env.MONGO_CONNECTION_STRING;
  if (!dir || !url) {
    process.stderr.write(`upgrade-check: ${dir ? 'no database (--mongo or MONGO_CONNECTION_STRING)' : 'the API code was not found (API_DIR, ../api or /api)'}\n`);
    return 2;
  }
  // The API's own settings, for the models that read them (the session index's expiry).
  const env = { NODE_ENV: 'production', API_PORT: '3000', MONGO_CONNECTION_STRING: url, MONGO_COLLECTION: 'patches',
    PUBLIC_BASE_URL: 'http://127.0.0.1', SESSION_SECRET: 'upgrade-check-not-a-secret-0123456789', UPLOAD_PATH: '/nonexistent', C_PATH: '/nonexistent',
    SYSEX_PATH: '/nonexistent', JS_PATH: '/nonexistent' };
  Object.keys(env).forEach(name => { if (!process.env[name]) process.env[name] = env[name]; });
  const Patch = require(path.join(dir, 'lib', 'patch'));
  const expected = expectedIndexes(dir);

  const driver = require(require.resolve('mongodb', { paths: [ dir ] }));
  const db = await driver.MongoClient.connect(url);
  const patchesName = opts.collection || process.env.MONGO_COLLECTION || 'patches';
  const read = name => db.collection(name === 'patches' ? patchesName : name).find({}).toArray();
  const indexes = name => db.collection(name).indexes().catch(() => []);
  const sysex = opts.sysex || process.env.SYSEX_PATH;
  const sysexFiles = sysex && fs.existsSync(sysex) ? fs.readdirSync(sysex) : null;

  let found;
  try {
    found = await gather(read, indexes, { Patch, expected, sysexFiles });
  } finally {
    await db.close();
  }
  const saved = opts.compare ? JSON.parse(fs.readFileSync(opts.compare, 'utf8')) : null;
  const { lines, problems } = report(found, saved, !!opts.save);
  lines.forEach(line => process.stdout.write(`${line}\n`));
  problems.forEach(line => process.stdout.write(`PROBLEM ${line}\n`));
  if (opts.save) {
    fs.writeFileSync(opts.save, JSON.stringify({ collections: found.collections, patches: found.patches, digests: found.digests }, null, 2) + '\n');
    process.stdout.write('saved the counts and digests\n');
  }
  process.stdout.write(problems.length ? 'RESULT FAILED\n' : 'RESULT ok\n');
  return problems.length ? 1 : 0;
};

if (require.main === module) {
  main().then(code => process.exit(code), err => {
    process.stderr.write(`upgrade-check: ${err && err.message ? err.message : err}\n`);
    process.exit(1);
  });
}

module.exports = { COLLECTIONS, expectedIndexes, sameIndex, readProblems, saveProblem, digest, gather, report, parseArgs };
