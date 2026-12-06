'use strict';
// The real patches of the test server (bin/testserver, docs/testserver.md, issue43): a small, representative
// subset of the operator's live-data subset, staged by test/stage-live-subset.sh into a directory (build/live-data).
//
//   node test/preview/seed-real.js select STAGED OUT      choose the patches; write OUT in the layout migrate/migrate.js reads
//   API_URL=... MONGO_URL=... SESSION_SECRET=... API_DIR=... node test/preview/seed-real.js build OUT
//                                                          compile the chosen patches whose sources are all uploaded
//
// `select` prints one line per chosen patch and why, and the totals. The choice is deterministic (the same
// subset gives the same patches) and works through the migration, so the patches are loaded the way the
// real library will be (`migrate.js --apply`), with their stars, authors, tags and any build the subset has.
//
// Choice, in order, never more than MAX (60) patches, published patches only unless they have files:
//   1. every patch the subset has uploaded sources or a build (.syx or web build) for (the only ones that can be built or have a build);
//   2. the most starred patch of each compilation type (cpp, pd, gen, faust, heavy, maximilian, soul, none set);
//   3. the most starred patch of each of the 12 authors with most published patches;
//   4. the most starred patch of each tag;
//   5. the 5 most starred and the 3 most downloaded.
// Patches by wpUserId 4242, 4243 and 4244 are left out: 4242 is seed-and-build.js's seeding user, and 4242 to 4244 are
// the test users the sign-in page offers (test/preview/oidc-wrapper.js), who must own only the fixtures (a star by one
// of them still loads, as that user).
// Ties go to the lower _id.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX = 60;
const RESERVED_WP_USERS = [ 4242, 4243, 4244, 4245 ];

const readDump = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  .map(line => ({ line, doc: JSON.parse(line) }));
const oid = doc => (doc._id && doc._id.$oid) || String(doc._id);
const stars = doc => (doc.starList || []).length;
const authorKey = doc => {
  const a = doc.author || {};
  return a.wordpressId !== undefined && a.wordpressId !== null ? `wp${a.wordpressId}` : `name:${a.name || ''}`;
};
const type = doc => doc.compilationType || 'none';

const list = dir => {
  try {
    return fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
};

const select = (staged, out) => {
  const entries = readDump(path.join(staged, 'dump', 'patches.json'));
  const uploads = new Set(list(path.join(staged, 'patch-files')));
  const builds = new Set(list(path.join(staged, 'sysex')).map(f => f.replace(/\.syx$/, '')));
  const webBuilds = new Set(list(path.join(staged, 'js')).map(f => f.replace(/\.min\.js$/, '')));
  const byStars = (a, b) => stars(b.doc) - stars(a.doc) || (oid(a.doc) < oid(b.doc) ? -1 : 1);
  const byDownloads = (a, b) => (b.doc.downloadCount || 0) - (a.doc.downloadCount || 0) || (oid(a.doc) < oid(b.doc) ? -1 : 1);
  const usable = entries.filter(e => !(e.doc.author && RESERVED_WP_USERS.includes(Number(e.doc.author.wordpressId))));
  const published = usable.filter(e => e.doc.published === true).sort(byStars);

  const chosen = new Map();
  const add = (entry, why) => {
    if (entry && chosen.size < MAX && !chosen.has(oid(entry.doc))) {
      chosen.set(oid(entry.doc), { entry, why });
    }
  };

  usable.filter(e => uploads.has(oid(e.doc)) || builds.has(e.doc.seoName) || webBuilds.has(e.doc.seoName)).sort(byStars)
    .forEach(e => add(e, uploads.has(oid(e.doc)) ? 'uploaded sources' : 'build in the subset'));
  [ ...new Set(published.map(e => type(e.doc))) ].sort()
    .forEach(t => add(published.find(e => type(e.doc) === t), `compilation type ${t}`));

  const perAuthor = new Map();
  published.forEach(e => perAuthor.set(authorKey(e.doc), (perAuthor.get(authorKey(e.doc)) || 0) + 1));
  [ ...perAuthor ].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 12)
    .forEach(([ k ]) => add(published.find(e => authorKey(e.doc) === k), `author ${k}`));

  const tags = [ ...new Set(published.flatMap(e => e.doc.tags || [])) ].sort();
  tags.forEach(t => add(published.find(e => (e.doc.tags || []).includes(t)), `tag ${t}`));

  published.slice(0, 5).forEach(e => add(e, 'most starred'));
  [ ...published ].sort(byDownloads).slice(0, 3).forEach(e => add(e, 'most downloaded'));

  const dest = path.resolve(out);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.join(dest, 'dump'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'patch-files'));
  fs.mkdirSync(path.join(dest, 'sysex'));
  fs.mkdirSync(path.join(dest, 'js'));
  const picked = [ ...chosen.values() ].sort((a, b) => (oid(a.entry.doc) < oid(b.entry.doc) ? -1 : 1));
  fs.writeFileSync(path.join(dest, 'dump', 'patches.json'), picked.map(p => p.entry.line).join('\n') + '\n');
  fs.copyFileSync(path.join(staged, 'wp-users.tsv'), path.join(dest, 'wp-users.tsv'));
  picked.forEach(({ entry: { doc }, why }) => {
    const id = oid(doc);
    if (uploads.has(id)) {
      fs.cpSync(path.join(staged, 'patch-files', id), path.join(dest, 'patch-files', id), { recursive: true, preserveTimestamps: true });
    }
    if (builds.has(doc.seoName)) {
      fs.copyFileSync(path.join(staged, 'sysex', `${doc.seoName}.syx`), path.join(dest, 'sysex', `${doc.seoName}.syx`));
    }
    if (webBuilds.has(doc.seoName)) {
      fs.copyFileSync(path.join(staged, 'js', `${doc.seoName}.min.js`), path.join(dest, 'js', `${doc.seoName}.min.js`));
    }
    process.stdout.write(`${id} ${doc.seoName} ${type(doc)} ${doc.published === true ? 'published' : 'private'} stars=${stars(doc)} ` +
      `tags=[${(doc.tags || []).join(',')}] author=${authorKey(doc)}: ${why}\n`);
  });
  const docs = picked.map(p => p.entry.doc);
  process.stdout.write(`selected ${docs.length} of ${entries.length} patches: ${new Set(docs.map(type)).size} compilation types, ` +
    `${new Set(docs.map(authorKey)).size} authors, ${new Set(docs.flatMap(d => d.tags || [])).size} tags, ` +
    `${docs.filter(d => d.published === true).length} published\n`);
};

// A patch can be compiled when every source is one of the uploads (wp-content/uploads/patch-files) and present.
const uploadedOnly = (doc, dir) => {
  const sources = doc.github || [];
  if (!sources.length) {
    return false;
  }
  const have = list(path.join(dir, 'patch-files', oid(doc)));
  return sources.every(s => /\/wp-content\/uploads\/patch-files\//.test(s) && have.length > 0 &&
    have.includes(decodeURIComponent(s.split('/').pop())));
};

const build = async out => {
  const env = name => {
    if (!process.env[name]) {
      throw new Error(`${name} is not set`);
    }
    return process.env[name];
  };
  const api = env('API_URL');
  const secret = env('SESSION_SECRET');
  const { MongoClient, ObjectId } = require(require.resolve('mongodb', { paths: [ env('API_DIR') ] }));
  const docs = readDump(path.join(path.resolve(out), 'dump', 'patches.json')).map(e => e.doc)
    .filter(d => uploadedOnly(d, path.resolve(out)));

  // A session for a temporary admin, so PUT /builds/:id is authorised for every patch (as seed-and-build.js).
  const db = await MongoClient.connect(env('MONGO_URL'));
  const wpUserId = 990000001; // not a WordPress id; removed again below
  await db.collection('users').insertOne({ wpUserId, displayName: 'Real Patch Builder', isAdmin: true, identities: [], createdAt: new Date() });
  const user = await db.collection('users').findOne({ wpUserId });
  const sid = crypto.randomBytes(24).toString('base64url');
  const now = new Date();
  await db.collection('sessions').insertOne({
    sidHash: crypto.createHmac('sha256', secret).update(sid).digest('hex'), userId: String(user._id), createdAt: now, lastSeen: now,
  });
  await db.close();

  let failed = 0;
  for (const doc of docs) {
    const response = await fetch(`${api}/builds/${oid(doc)}`, {
      method: 'PUT', headers: { Cookie: `opl_session=${sid}`, 'X-Requested-With': 'XMLHttpRequest' }, signal: AbortSignal.timeout(300000),
    });
    let body = null;
    try {
      body = await response.json();
    } catch (e) { /* not JSON */ }
    if (response.status === 200 && body && body.success === true) {
      process.stderr.write(`built ${doc.seoName} (${oid(doc)})\n`);
    } else {
      // Real patches can be broken (an upload that is not source): the page then shows no build, as on the live site.
      failed++;
      process.stderr.write(`NOTE ${doc.seoName} (${oid(doc)}) did not build: HTTP ${response.status} ${String(body && body.message).slice(0, 200)} ${String((body && (body.stderr || body.stdout)) || '').slice(-2500)}\n`);
    }
  }
  const cleanup = await MongoClient.connect(env('MONGO_URL'));
  await cleanup.collection('sessions').deleteOne({ sidHash: crypto.createHmac('sha256', secret).update(sid).digest('hex') });
  await cleanup.collection('users').deleteOne({ wpUserId });
  await cleanup.close();
  process.stderr.write(`compiled ${docs.length - failed} of ${docs.length} real patches with uploaded sources\n`);
  void ObjectId;
};

const [ , , cmd, a, b ] = process.argv;
if (cmd === 'select' && a && b) {
  select(a, b);
} else if (cmd === 'build' && a) {
  build(a).catch(error => {
    process.stderr.write(`${(error && error.stack) || error}\n`);
    process.exit(1);
  });
} else {
  process.stderr.write('usage: seed-real.js select STAGED OUT | build OUT\n');
  process.exit(2);
}
