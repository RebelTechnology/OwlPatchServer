#!/usr/bin/env node
'use strict';

/**
 * Parity check: the migrated site, through its HTTP front door, against what the live site answered for
 * the same copy of the data (lib/old-api.js works that out from the source itself). See migrate/README.md.
 *
 *   node migrate/parity.js --source DIR --base http://127.0.0.1:PORT [--dump FILE] [--users FILE]
 *        [--sample N] [--compile N --oidc-container NAME --syx-check compiler/test/syx.js]
 *
 * With --sample N the check is a light data-sanity pass instead (for the operator's real data, where an exhaustive
 * per-patch sweep is not wanted): the counts of patches, authors, tags and stars against the dump's, then the
 * pages, sources and builds of a sample only (every patch with an uploaded source or a build present in the
 * source, plus the first N by id), then --compile as below. PARITY_SAMPLE in the environment is the default for
 * --sample (so ci/full.d/91-parity.sh runs the light pass without changing). It prints "ok sanity ..." instead of "ok lists ...".
 *
 * Checks, one request at a time:
 *   lists     GET /api/patches, the same with ?author.name= for every author name and ?author.wordpressId= for
 *             every author id, GET /api/authors and /api/tags (with and without onlyForPublicPatches=0): the
 *             same patches, in the old order, with the same summary fields;
 *   pages     GET /api/patch/?seoName= and /api/patch/:id for every patch, published or not: every stored field
 *             as in the dump (stars one per user, source URLs moved), the author's name, which builds exist;
 *   sources   every uploaded source the live site could serve fetches through the API with the same bytes (one
 *             it could not serve is a 404 here too); GitHub URLs are unchanged (not fetched: third party);
 *   builds    every build of the source downloads through GET /api/builds/:id (inline, so downloadCount is not
 *             touched) with the same bytes;
 *   compile   with --compile N: N patches whose sources are all uploads recompile (PUT /api/builds/:id, signed
 *             in through the mock provider as an administrator) and give a well-formed .syx. This replaces those
 *             patches' builds: run it last, and only against a copy.
 * Prints "ok" lines and "FAIL" lines, then "PARITY ok" or "PARITY FAIL <n>"; exit status 0 or 1.
 */

const fs = require('fs');
const path = require('path');

const source = require('./lib/source');
const old = require('./lib/old-api');
const { client } = require('./lib/client');
const { equal, isPlainObject } = require('./lib/values');

const usage = message => {
  process.stderr.write(`parity: ${message}\nusage: node migrate/parity.js --source DIR --base URL [--dump FILE] [--users FILE] [--sample N] [--compile N --oidc-container NAME --syx-check FILE]\n`);
  process.exit(2);
};

const parseArgs = argv => {
  const opts = { compile: 0, sample: process.env.PARITY_SAMPLE || 0 };
  const valued = [ 'source', 'base', 'dump', 'users', 'compile', 'sample', 'oidc-container', 'syx-check' ];
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !valued.includes(name) || i + 1 >= argv.length) {
      usage(`bad argument ${argv[i]}`);
    }
    opts[name] = argv[++i];
  }
  if (!opts.source || !opts.base) {
    usage('--source and --base are required');
  }
  opts.compile = parseInt(opts.compile, 10) || 0;
  opts.sample = parseInt(opts.sample, 10) || 0;
  if (opts.compile && (!opts['oidc-container'] || !opts['syx-check'])) {
    usage('--compile needs --oidc-container and --syx-check');
  }
  return opts;
};

// The same value as JSON gives it (ObjectId as hex, Date as ISO string).
const asJson = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  const src = source.load(path.resolve(opts.source), {
    dump: opts.dump && path.resolve(opts.dump),
    users: opts.users && path.resolve(opts.users),
  });
  const docs = src.docs.filter(d => d && d._id && d._id.hex);
  const users = src.users;
  const http = client(opts.base.replace(/\/+$/, ''));
  const byId = new Map(docs.map(d => [ d._id.hex, d ]));

  const failures = [];
  const counts = {};
  const fail = text => {
    failures.push(text);
    if (failures.length <= 100) {
      process.stdout.write(`FAIL ${text}\n`);
    }
  };
  const ok = (what, n) => {
    counts[what] = (counts[what] || 0) + (n === undefined ? 1 : n);
  };
  const get = async url => {
    const r = await http.call('GET', url);
    return r;
  };

  // The stars of a response against the dump's: one per user, the earliest time.
  const checkStars = (where, got, doc) => {
    const want = old.stars(doc);
    const list = Array.isArray(got) ? got : [];
    const ids = list.map(s => s && s.userId);
    if (new Set(ids).size !== ids.length) {
      return fail(`${where}: starList has a user twice: ${JSON.stringify(ids)}`);
    }
    if (ids.length !== want.size || !ids.every(id => want.has(id) && equal(asJson(want.get(id)), asJson(list.find(s => s.userId === id).timeStamp)))) {
      return fail(`${where}: starList ${JSON.stringify(list)}, expected one star per user ${JSON.stringify([ ...want ])}`);
    }
    return true;
  };

  const SUMMARY = [ 'name', 'seoName', 'tags', 'creationTimeUtc', 'published', 'description', 'downloadCount' ];
  const checkSummary = (where, got, doc) => {
    let good = true;
    SUMMARY.forEach(field => {
      if (!equal(asJson(got[field]), asJson(doc[field]))) {
        good = fail(`${where}: ${field} ${JSON.stringify(got[field])}, expected ${JSON.stringify(asJson(doc[field]))}`) && false;
      }
    });
    const author = isPlainObject(got.author) ? got.author : {};
    const storedName = isPlainObject(doc.author) ? doc.author.name : undefined;
    if (author.name !== storedName) {
      good = fail(`${where}: author.name ${JSON.stringify(author.name)}, expected ${JSON.stringify(storedName)}`) && false;
    }
    if ((author.wordpressId === undefined ? null : author.wordpressId) !== old.wpIdOf(doc.author)) {
      good = fail(`${where}: author.wordpressId ${JSON.stringify(author.wordpressId)}, expected ${old.wpIdOf(doc.author)}`) && false;
    }
    return checkStars(where, got.starList, doc) && good;
  };

  // A list answer against the expected documents: the same ids, in the old order, with the same summaries.
  const checkList = async (url, expected) => {
    const r = await get(url);
    if (r.status !== 200 || !r.body || r.body.success !== true || !Array.isArray(r.body.result)) {
      return fail(`GET ${url}: ${r.status} ${r.buffer.toString('utf8').slice(0, 200)}`);
    }
    const got = r.body.result;
    const gotIds = got.map(p => p._id);
    const wantIds = expected.map(d => d._id.hex);
    const missing = wantIds.filter(id => !gotIds.includes(id));
    const extra = gotIds.filter(id => !wantIds.includes(id));
    if (missing.length || extra.length || gotIds.length !== wantIds.length || r.body.count !== wantIds.length) {
      return fail(`GET ${url}: ${gotIds.length} patches (count ${r.body.count}), expected ${wantIds.length}; missing ${missing.join(',') || '-'}; unexpected ${extra.join(',') || '-'}`);
    }
    for (let i = 1; i < got.length; i++) {
      if (old.mongoCompare(got[i - 1].name, got[i].name) > 0) {
        return fail(`GET ${url}: not sorted by name ignoring case: ${JSON.stringify(got[i - 1].name)} before ${JSON.stringify(got[i].name)}`);
      }
    }
    let good = true;
    got.forEach(p => {
      good = checkSummary(`GET ${url} ${p._id}`, p, byId.get(p._id)) && good;
    });
    if (good) {
      ok('lists');
    }
    return good;
  };

  process.stdout.write(`parity: ${docs.length} patches, ${users.size} WordPress users, against ${opts.base}\n`);

  const sanity = opts.sample > 0;
  let pageDocs = docs;
  if (sanity) {
    // Counts, from the dump, against what the API reports.
    const sum = list => list.reduce((n, d) => n + old.stars(d).size, 0);
    const counted = (what, got, want) => {
      if (got !== want) {
        return fail(`${what}: ${got}, expected ${want} from the dump`);
      }
      counts[what.split(' ')[0]] = got;
      return true;
    };
    const published = old.list(docs);
    const all = await get('/api/patches');
    if (all.status !== 200 || !all.body || !Array.isArray(all.body.result)) {
      fail(`GET /api/patches: ${all.status}`);
    } else {
      counted('patches (GET /api/patches count)', all.body.count, published.length);
      counted('patches (GET /api/patches result)', all.body.result.length, published.length);
      const byApi = new Map(all.body.result.map(p => [ p._id, p ]));
      counted('stars (published patches)', all.body.result.reduce((n, p) => n + (Array.isArray(p.starList) ? p.starList.length : 0), 0), sum(published));
      const wrong = published.filter(d => !byApi.has(d._id.hex));
      if (wrong.length) {
        fail(`GET /api/patches lacks ${wrong.length} published patch(es), e.g. ${wrong[0]._id.hex}`);
      }
    }
    counts.patchesInDump = docs.length;
    counts.starsInDump = sum(docs);
    for (const [ query, onlyPublic ] of [ [ '', true ], [ '?onlyForPublicPatches=0', false ] ]) {
      const a = await get(`/api/authors${query}`);
      const t = await get(`/api/tags${query}`);
      if (a.status !== 200 || !Array.isArray(a.body && a.body.result) || t.status !== 200 || !Array.isArray(t.body && t.body.result)) {
        fail(`GET /api/authors${query} / /api/tags${query}: ${a.status} / ${t.status}`);
        continue;
      }
      counted(`authors${onlyPublic ? '' : 'All'} (GET /api/authors${query})`, a.body.result.length, old.authors(docs, users, onlyPublic).length);
      counted(`tags${onlyPublic ? '' : 'All'} (GET /api/tags${query})`, t.body.result.length, old.tags(docs, onlyPublic).length);
    }
    // The sample: patches with something on disk to check, then the first N by id.
    const present = doc => Object.values(old.builds(doc, src.root)).some(Boolean) ||
      (Array.isArray(doc.github) ? doc.github : []).some(u => {
        const c = old.classify(u);
        return c.kind === 'upload' && old.uploadFile(doc, c, src.root);
      });
    const chosen = new Set(docs.filter(present));
    counts.withFiles = chosen.size;
    [ ...docs ].sort((a, b) => (a._id.hex < b._id.hex ? -1 : 1)).slice(0, opts.sample).forEach(d => chosen.add(d));
    pageDocs = docs.filter(d => chosen.has(d));
  } else {
  // Lists.
  await checkList('/api/patches', old.list(docs));
  const names = [ ...new Set(docs.filter(d => d.published === true && isPlainObject(d.author) && typeof d.author.name === 'string').map(d => d.author.name)) ];
  for (const name of names) {
    await checkList(`/api/patches?author.name=${encodeURIComponent(name)}`, old.list(docs, { 'author.name': name }));
  }
  const ids = [ ...new Set(docs.map(d => old.wpIdOf(d.author)).filter(id => id !== null)) ];
  for (const id of ids) {
    await checkList(`/api/patches?author.wordpressId=${id}`, old.list(docs, { 'author.wordpressId': String(id) }));
  }
  for (const [ query, onlyPublic ] of [ [ '', true ], [ '?onlyForPublicPatches=0', false ] ]) {
    const a = await get(`/api/authors${query}`);
    const wantA = old.authors(docs, users, onlyPublic);
    const key = x => JSON.stringify([ x.name, x.wordpressId === undefined ? null : x.wordpressId ]);
    if (a.status !== 200 || !a.body || !Array.isArray(a.body.result)) {
      fail(`GET /api/authors${query}: ${a.status}`);
    } else if (!equal(a.body.result.map(key).sort(), wantA.map(key).sort())) {
      fail(`GET /api/authors${query}: ${JSON.stringify(a.body.result)}, expected ${JSON.stringify(wantA)}`);
    } else if (a.body.result.some((x, i) => i > 0 && old.jsLowerCompare(a.body.result[i - 1].name, x.name) > 0)) {
      fail(`GET /api/authors${query}: not sorted by name ignoring case`);
    } else {
      ok('lists');
    }
    const t = await get(`/api/tags${query}`);
    const wantT = old.tags(docs, onlyPublic);
    if (t.status !== 200 || !t.body || !Array.isArray(t.body.result)) {
      fail(`GET /api/tags${query}: ${t.status}`);
    } else if (!equal([ ...t.body.result ].sort(), [ ...wantT ].sort()) ||
      t.body.result.some((x, i) => i > 0 && old.mongoCompare(t.body.result[i - 1], x) > 0)) {
      fail(`GET /api/tags${query}: ${JSON.stringify(t.body.result)}, expected ${JSON.stringify(wantT)}`);
    } else {
      ok('lists');
    }
  }
  }

  // Pages, sources, builds.
  const SKIP = new Set([ '_id', 'github', 'starList', 'author' ]);
  const sourcesNotOnOldSite = [];
  let githubKept = 0;
  for (const doc of pageDocs) {
    const id = doc._id.hex;
    const where = `patch ${id} (${doc.seoName})`;
    const r = await get(`/api/patch/?seoName=${encodeURIComponent(doc.seoName)}`);
    if (r.status !== 200 || !r.body || !isPlainObject(r.body.result)) {
      fail(`${where}: GET /api/patch/?seoName=: ${r.status} ${r.buffer.toString('utf8').slice(0, 200)}`);
      continue;
    }
    const page = r.body.result;
    const byIdPage = await get(`/api/patch/${id}`);
    if (byIdPage.status !== 200 || !byIdPage.body || !equal(byIdPage.body.result, page)) {
      fail(`${where}: GET /api/patch/${id} differs from the seoName answer (${byIdPage.status})`);
    }
    let good = page._id === id;
    if (!good) {
      fail(`${where}: _id ${page._id}`);
    }
    Object.keys(doc).filter(k => !SKIP.has(k)).forEach(field => {
      if (!equal(asJson(page[field]), asJson(doc[field]))) {
        good = fail(`${where}: ${field} ${JSON.stringify(page[field])}, expected ${JSON.stringify(asJson(doc[field]))}`) && false;
      }
    });
    const author = isPlainObject(page.author) ? page.author : {};
    if (author.name !== old.authorName(doc, users)) {
      good = fail(`${where}: author.name ${JSON.stringify(author.name)}, expected ${JSON.stringify(old.authorName(doc, users))}`) && false;
    }
    if ((author.wordpressId === undefined ? null : author.wordpressId) !== old.wpIdOf(doc.author)) {
      good = fail(`${where}: author.wordpressId ${JSON.stringify(author.wordpressId)}, expected ${old.wpIdOf(doc.author)}`) && false;
    }
    good = (doc.starList === undefined && page.starList === undefined ? true : checkStars(where, page.starList, doc)) && good;

    // Builds.
    const files = old.builds(doc, src.root);
    for (const [ format, flag ] of [ [ 'sysex', 'sysExAvailable' ], [ 'js', 'jsAvailable' ], [ 'c', 'cAvailable' ] ]) {
      if (page[flag] !== !!files[format]) {
        good = fail(`${where}: ${flag} ${page[flag]}, the live site had ${files[format] ? 'a' : 'no'} ${format} build`) && false;
      }
      if (files[format]) {
        const b = await get(`/api/builds/${id}?format=${format}&download=0`);
        if (b.status !== 200 || !b.buffer.equals(fs.readFileSync(files[format]))) {
          good = fail(`${where}: GET /api/builds/${id}?format=${format}: ${b.status}, ${b.buffer.length} bytes, not the live build (${fs.statSync(files[format]).size} bytes)`) && false;
        } else {
          ok('builds');
        }
      }
    }

    // Sources.
    const oldList = Array.isArray(doc.github) ? doc.github : [];
    const newList = Array.isArray(page.github) ? page.github : [];
    if (oldList.length !== newList.length) {
      good = fail(`${where}: ${newList.length} sources, expected ${oldList.length}`) && false;
    } else {
      for (let i = 0; i < oldList.length; i++) {
        const c = old.classify(oldList[i]);
        if (c.kind !== 'upload') {
          if (newList[i] !== oldList[i]) {
            good = fail(`${where}: source ${i} ${JSON.stringify(newList[i])}, expected it unchanged: ${JSON.stringify(oldList[i])}`) && false;
          } else if (c.kind === 'github') {
            githubKept++;
          }
          continue;
        }
        const prefix = `/api/patch/${id}/files/`;
        if (typeof newList[i] !== 'string' || !newList[i].startsWith(prefix) || !/^[A-Za-z0-9._-]+$/.test(newList[i].slice(prefix.length))) {
          good = fail(`${where}: source ${i} ${JSON.stringify(newList[i])} is not a file of the patch's in the API (was ${oldList[i]})`) && false;
          continue;
        }
        const file = old.uploadFile(doc, c, src.root);
        const s = await get(newList[i]);
        if (file) {
          if (s.status !== 200 || !s.buffer.equals(fs.readFileSync(file))) {
            good = fail(`${where}: GET ${newList[i]}: ${s.status}, not the bytes of ${path.relative(src.root, file)}`) && false;
          } else {
            ok('sources');
          }
        } else if (s.status !== 404) {
          good = fail(`${where}: GET ${newList[i]}: ${s.status}; the live site had no such file, so 404 was expected`) && false;
        } else {
          sourcesNotOnOldSite.push(`${id}: ${oldList[i]}`);
        }
      }
    }
    if (good) {
      ok('pages');
    }
  }

  // A sample recompiles.
  if (opts.compile) {
    const { check } = require(path.resolve(opts['syx-check']));
    const rank = { cpp: 0, faust: 1, soul: 2, pd: 3, heavy: 4, gen: 5, maximilian: 6 };
    const candidates = docs.filter(doc => {
      const list = Array.isArray(doc.github) ? doc.github : [];
      return list.length && list.every(u => {
        const c = old.classify(u);
        return c.kind === 'upload' && old.uploadFile(doc, c, src.root);
      });
    });
    // A patch the live site built compiles; one without a build may be a source that never compiled there (a user's
    // upload that fails), so those come last.
    const built = doc => (old.builds(doc, src.root).sysex ? 0 : 1);
    candidates.sort((a, b) => built(a) - built(b) || (rank[a.compilationType] ?? 9) - (rank[b.compilationType] ?? 9) || old.mongoCompare(a.name, b.name));
    // One of each compilation type first, then the rest in order.
    const sample = [];
    const types = new Set();
    candidates.forEach(d => {
      if (sample.length < opts.compile && !types.has(d.compilationType)) {
        types.add(d.compilationType);
        sample.push(d);
      }
    });
    candidates.forEach(d => {
      if (sample.length < opts.compile && !sample.includes(d)) {
        sample.push(d);
      }
    });
    if (sample.length < opts.compile) {
      fail(`compile: only ${sample.length} patch(es) have all their sources uploaded, ${opts.compile} wanted`);
    }
    if (sample.length) {
      const me = await http.signIn(opts['oidc-container'], { sub: 'parity-admin', name: 'Parity Admin', wp_user_id: 2000000001, wp_admin: true });
      process.stdout.write(`parity: signed in as ${me.displayName} (wpUserId ${me.wpUserId}, admin ${me.isAdmin})\n`);
      for (const doc of sample) {
        const id = doc._id.hex;
        const r = await http.call('PUT', `/api/builds/${id}`, { json: { format: 'sysex' }, timeoutMs: 600000 });
        if (r.status !== 200 || !r.body || r.body.success !== true) {
          fail(`compile ${id} (${doc.seoName}, ${doc.compilationType}): ${r.status} ${JSON.stringify(r.body && { message: r.body.message, stderr: String(r.body.stderr || '').slice(-400) })}`);
          continue;
        }
        const b = await get(`/api/builds/${id}?format=sysex&download=0`);
        try {
          const info = check(b.buffer);
          process.stdout.write(`ok compile ${doc.seoName} (${doc.compilationType}): ${info.size} bytes in ${info.messages} messages\n`);
          ok('compiled');
        } catch (e) {
          fail(`compile ${id} (${doc.seoName}): the new .syx is not well formed: ${e.message}`);
        }
      }
    }
  }

  if (sourcesNotOnOldSite.length) {
    process.stdout.write(`note: ${sourcesNotOnOldSite.length} source(s) the live site could not serve either (404 on both): ${sourcesNotOnOldSite.slice(0, 10).join('; ')}\n`);
  }
  process.stdout.write(`note: ${githubKept} GitHub source URL(s) unchanged (fetched by the browser from GitHub, as before; not fetched here)\n`);
  if (sanity) {
    process.stdout.write(`ok sanity patches=${counts.patches}published/${counts.patchesInDump}total authors=${counts.authors}public/${counts.authorsAll}all tags=${counts.tags}public/${counts.tagsAll}all stars=${counts.stars}published/${counts.starsInDump}total sample=${pageDocs.length} (${counts.withFiles} with files) pages=${counts.pages || 0} sources=${counts.sources || 0} builds=${counts.builds || 0} compiled=${counts.compiled || 0}\n`);
  } else
  process.stdout.write(`ok lists=${counts.lists || 0} pages=${counts.pages || 0}/${docs.length} sources=${counts.sources || 0} builds=${counts.builds || 0} compiled=${counts.compiled || 0}\n`);
  if (failures.length) {
    process.stdout.write(`PARITY FAIL ${failures.length}\n`);
    process.exit(1);
  }
  process.stdout.write('PARITY ok\n');
};

main().catch(error => {
  process.stderr.write(`parity: ${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
