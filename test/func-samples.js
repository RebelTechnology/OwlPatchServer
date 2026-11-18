#!/usr/bin/env node
'use strict';

// Computes deterministic samples from the MIGRATED data for test/func-migrated.sh, so the UI assertions use
// real migrated names/tags/terms (which differ from the synthetic fixtures), not hard-coded ones.
//
//   node test/func-samples.js <patches.json> <siteBaseUrl> <buildsDir>
//
// <patches.json> is the body of GET /api/patches (count/result, the published patches the SPA lists).
// <buildsDir> is the staged subset's SysEx build directory (DEST/sysex from test/stage-live-subset.sh): each
// <seoName>.syx there is a build the migration loaded, so the patch of that seoName has a SysEx build.
// Prints KEY=VALUE lines the shell `eval`s:
//   SORT_TOP3            the first three Latest-list titles (public patches, by creationTimeUtc desc), joined
//                        by ' || ' -- the exact order the SPA renders (containers/PatchListPage/selectors.js).
//   SEARCH_TERM          a term present in some published patch names but not all; SEARCH_COUNT its match count
//                        (name/description/author/tags, case-insensitive), as the SPA's search filters.
//   TAG_NAME, TAG_COUNT  a tag on at least one and not all published patches, and how many published patches.
//   DOWNLOAD_SEO         a patch that has a SysEx build (a build file whose seoName the API confirms exists and
//                        serves, published or not -- a private patch is retrievable by direct link, api/routes/
//                        patch.js); DOWNLOAD_COUNT_BEFORE its current downloadCount.
// Exits non-zero (with a message on stderr) if any sample cannot be found, so the test fails rather than
// weakening an assertion.

const fs = require('fs');

const die = message => { process.stderr.write(`func-samples: ${message}\n`); process.exit(1); };

const [ patchesFile, base, buildsDir ] = process.argv.slice(2);
if (!patchesFile || !base || !buildsDir) { die('usage: func-samples.js <patches.json> <siteBaseUrl> <buildsDir>'); }

let body;
try { body = JSON.parse(fs.readFileSync(patchesFile, 'utf8')); } catch (e) { die(`cannot read ${patchesFile}: ${e.message}`); }
const all = Array.isArray(body.result) ? body.result : [];
const published = all.filter(p => p && p.published);
if (!published.length) { die('no published patches'); }

// --- SORT: Latest = public patches by creationTimeUtc, newest first (selectors.js sortByCreationTime) --------
const byTime = published.slice().sort((a, b) => b.creationTimeUtc - a.creationTimeUtc);
const top3 = byTime.slice(0, 3).map(p => p.name);
if (top3.length < 3) { die('fewer than 3 published patches; cannot assert a top-3 sort order'); }

// --- SEARCH: a term in some names but not all. The SPA searches name+description+author.name+tags. ----------
// Pick a word from the most common patch-name word that is in >0 and <all names, long enough to be specific.
const nameOf = p => (p.name || '');
const matchCount = term => {
  const t = term.toLowerCase();
  return published.filter(p => {
    const arr = [ nameOf(p), p.description, p.author && p.author.name ].concat(p.tags || []);
    return arr.some(s => typeof s === 'string' && s.toLowerCase().includes(t));
  }).length;
};
const wordCounts = new Map();
for (const p of published) {
  const seen = new Set();
  for (const w of nameOf(p).split(/[^A-Za-z0-9]+/)) {
    if (w.length < 4) { continue; }
    const lw = w.toLowerCase();
    if (seen.has(lw)) { continue; }
    seen.add(lw);
    wordCounts.set(lw, (wordCounts.get(lw) || 0) + 1);
  }
}
let searchTerm = null;
let searchCount = 0;
// Prefer a term matching a handful of patches (clearly a narrow, non-trivial result), else any partial match.
const candidates = [ ...wordCounts.entries() ]
  .filter(([ , n ]) => n >= 1 && n < published.length)
  .sort((a, b) => {
    const score = n => (n >= 2 && n <= Math.max(2, Math.floor(published.length / 4)) ? 0 : 1);
    return score(a[1]) - score(b[1]) || b[1] - a[1] || a[0].localeCompare(b[0]);
  });
for (const [ word ] of candidates) {
  const c = matchCount(word);
  if (c > 0 && c < published.length) { searchTerm = word; searchCount = c; break; }
}
if (!searchTerm) { die('could not find a search term that matches some but not all published patches'); }

// --- TAG: a tag on at least one and not all published patches ------------------------------------------------
const tagCounts = new Map();
for (const p of published) {
  for (const tag of (p.tags || [])) {
    if (typeof tag !== 'string' || !tag) { continue; }
    tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }
}
const tagEntries = [ ...tagCounts.entries() ].filter(([ , n ]) => n >= 1 && n < published.length)
  // Prefer a mid-sized tag (clear narrowing), deterministic tie-break by name.
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
if (!tagEntries.length) { die('no tag that is on some but not all published patches'); }
const [ tagName, tagPatchCount ] = tagEntries[0];

// --- DOWNLOAD: a patch with a SysEx build. The staged builds dir lists <seoName>.syx for each loaded build;
// confirm each through the API (direct link works for private patches too) and take the first with a build.
const main = async () => {
  let buildSeos;
  try {
    buildSeos = fs.readdirSync(buildsDir).filter(f => /\.syx$/i.test(f)).map(f => f.replace(/\.syx$/i, ''));
  } catch (e) { die(`cannot read builds dir ${buildsDir}: ${e.message}`); }
  if (!buildSeos.length) { die(`no .syx builds in ${buildsDir}; cannot check download`); }
  buildSeos.sort(); // deterministic
  let chosen = null;
  for (const seo of buildSeos) {
    let detail;
    try {
      const r = await fetch(`${base}/api/patch/?seoName=${encodeURIComponent(seo)}`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) { continue; }
      detail = (await r.json()).result;
    } catch (e) { continue; }
    if (detail && detail.seoName && detail.sysExAvailable === true) {
      chosen = detail;
      break;
    }
  }
  if (!chosen) { die('no patch with a SysEx build is served by the API; cannot check download'); }

  const out = {
    SORT_TOP3: top3.join(' || '),
    SEARCH_TERM: searchTerm,
    SEARCH_COUNT: searchCount,
    TAG_NAME: tagName,
    TAG_COUNT: tagPatchCount,
    DOWNLOAD_SEO: chosen.seoName,
    DOWNLOAD_COUNT_BEFORE: chosen.downloadCount || 0,
  };
  // Single-quote values for safe shell eval (escape any embedded single quotes).
  const q = v => `'${String(v).replace(/'/g, `'\\''`)}'`;
  for (const [ k, v ] of Object.entries(out)) {
    process.stdout.write(`${k}=${q(v)}\n`);
  }
};

main().catch(e => die(e && e.message ? e.message : String(e)));
