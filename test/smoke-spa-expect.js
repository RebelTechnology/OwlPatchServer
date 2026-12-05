#!/usr/bin/env node
'use strict';
// Prints, as shell assignments, what test/smoke-spa.sh expects the SPA to show for a
// fixture set: computed from the fixture list the way the SPA's selectors do
// (spa/src/containers/PatchListPage/selectors.js), so the smoke follows the fixtures.
//
//   eval "$(node test/smoke-spa-expect.js synthetic)"

const fs = require('fs');
const path = require('path');
const { createHandler } = require('./fixtures/serve');

const handler = createHandler(process.argv[2]);
// What this fixture set proves in the smoke. The real API snapshot has only the API JSON
// (fetch.js does not download the uploaded sources or the web builds, which the live-site
// rules keep us from bulk-fetching); the synthetic set carries the sources and a web build.
// So the list/search/filter assertions run on whichever set is asked for, and the patch-page
// preview and source assertions (WEB_*, MULTI_*, PD_*, GEN_*, and EDITOR_* for the Pd editor route) are
// emitted only when the set has local sources, i.e. the synthetic set.
const read = request => {
  const e = handler.manifest.entries.find(x => x.request === request);
  if (!e) throw new Error('not in the fixtures: ' + request);
  return JSON.parse(fs.readFileSync(path.join(handler.dir, e.file), 'utf8'));
};
const detail = seoName => read('/api/patch/?seoName=' + encodeURIComponent(seoName)).result;

// The live /api/patches/ list carries author.wordpressId but not author.name; the SPA fills
// the name in from /api/authors/ (spa/src/reducers/patches.js addMissingAuthorNamesToPatches).
// Mirror that here so the author filter, the author total and search match what the SPA shows.
const authors = read('/api/authors/').result;
const authorName = new Map(authors.filter(a => a.wordpressId != null).map(a => [a.wordpressId, a.name]));
const all = read('/api/patches/').result;
for (const p of all) {
  if (p.author && p.author.wordpressId != null && !p.author.name && authorName.has(p.author.wordpressId)) {
    p.author.name = authorName.get(p.author.wordpressId);
  }
}
const pub = all.filter(p => p.published);
const authorsOf = list => new Set(list.map(p => p.author.wordpressId || p.author.name)).size;
const byTime = pub.slice().sort((a, b) => b.creationTimeUtc - a.creationTimeUtc);
const popularity = p => (p.downloadCount || 0) * 4 + (p.downloadToOwl || 0) * 2 + (p.browserPlays || 0)
  + ((p.starList && p.starList.length) || 0) * 20;
const popular = byTime.slice().sort((a, b) => popularity(b) - popularity(a));

// The author and the tag with the most public patches (ties: first in the list).
const most = keyOf => {
  const counts = new Map();
  for (const p of pub) for (const k of keyOf(p)) counts.set(k, (counts.get(k) || 0) + 1);
  let best = null;
  for (const [k, n] of counts) if (!best || n > best[1]) best = [k, n];
  return best;
};
const [author, authorCount] = most(p => [p.author.name]);
// A tag that is not on every patch, so the filter visibly narrows the list.
const [tag, tagCount] = most(p => (p.tags || []).filter(t => pub.some(q => !(q.tags || []).includes(t))));

// Search: a word from the most recent patch's name, matched as the SPA does (name,
// description, author name, tags; case-insensitive substring). Pick the newest patch
// whose name has a word long enough to be a useful term.
const termOf = name => (name.split(/\s+/).filter(w => w.length > 3).pop() || '').toLowerCase();
const term = (byTime.map(p => termOf(p.name)).find(t => t) || termOf(pub[0].name));
const searchCount = pub.filter(p => [p.name, p.description, p.author.name].concat(p.tags || [])
  .some(s => s && s.toLowerCase().includes(term))).length;

const priv = all.find(p => !p.published);

// A patch for the patch page's About tab: a public patch with parameters and a SysEx build,
// so the About assertions (name, parameters, "SysEx") are meaningful. Its detail is fetched
// from the mock, so it works on any set, including the real snapshot. Prefer one with the most
// parameters.
const aboutDetails = pub.map(p => detail(p.seoName));
const about = aboutDetails
  .filter(d => (d.parameters || []).length && d.sysExAvailable)
  .sort((a, b) => (b.parameters || []).length - (a.parameters || []).length)[0]
  || aboutDetails.find(d => (d.parameters || []).length)
  || aboutDetails[0];

const q = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
const out = {
  FIXTURE_SET: handler.set,
  PUBLIC_COUNT: pub.length,
  AUTHOR_TOTAL: authorsOf(pub),
  LATEST_FIRST: byTime[0].name,
  POPULAR_FIRST: popular[0].name,
  AUTHOR: author, AUTHOR_COUNT: authorCount, AUTHOR_AUTHORS: 1,
  TAG: tag, TAG_COUNT: tagCount, TAG_AUTHORS: authorsOf(pub.filter(p => (p.tags || []).includes(tag))),
  SEARCH_TERM: term, SEARCH_COUNT: searchCount,
  PRIVATE_NAME: priv ? priv.name : '',
  ABOUT_SEO: about.seoName, ABOUT_NAME: about.name,
  ABOUT_PARAMS: (about.parameters || []).map(p => p.name).join('|'),
  ABOUT_SYSEX: about.sysExAvailable ? '1' : '',
};

// The patch-page preview and source assertions need the uploaded sources and a web build,
// which only the synthetic set carries locally. HAS_SOURCES says whether the smoke should
// run that block; when it can, pick a web-build patch for the preview, a multi-file patch,
// and a Pd and a gen patch for the source views.
const hasLocalSources = handler.manifest.entries.some(e => e.request.startsWith('/wp-content/uploads/patch-files/'));
out.HAS_SOURCES = hasLocalSources ? '1' : '';
if (hasLocalSources) {
  const details = aboutDetails;
  const pick = (label, test) => {
    const d = details.find(test);
    if (!d) throw new Error('no patch in the fixtures for ' + label);
    return d;
  };
  const web = pick('the preview', d => d.jsAvailable);
  const multiFile = d => (d.github || []).length > 1;
  const multi = details.find(d => multiFile(d) && /[^ -~]|["']/.test(d.name)) || pick('a multi-file source', multiFile);
  // A Pd file the API does not store (an upload URL) keeps the read-only drawing on the Source tab;
  // a stored one opens in the Pd editor there (EDITOR_* below).
  const stored = u => /^\/api\/patch\/[^/]+\/files\/[^/]+$/.test(u);
  const pd = pick('a Pd source', d => (d.github || []).some(u => /\.pd$/i.test(u) && !stored(u)));
  const gen = pick('a gen source', d => (d.github || []).some(u => /\.gendsp$/i.test(u)));
  Object.assign(out, {
    WEB_SEO: web.seoName, WEB_NAME: web.name,
    WEB_PARAMS: (web.parameters || []).map(p => p.name).join('|'),
    WEB_FILE: web.github[0].split('/').pop(),
    MULTI_SEO: multi.seoName, MULTI_NAME: multi.name, MULTI_FILES: multi.github.map(u => u.split('/').pop()).join('|'),
    PD_SEO: pd.seoName, GEN_SEO: gen.seoName,
  });
  // The Pd editor route (/patch/<seoName>/editor) opens a Pd patch whose files are stored by the API
  // (github entries /api/patch/<id>/files/<name>, served with an ETag).
  const editor = pick('the Pd editor route', d => ['pd', 'heavy', 'pdlang'].includes(d.compilationType)
    && (d.github || []).length > 0 && d.github.every(stored) && /\.pd$/i.test(d.github[0]));
  Object.assign(out, {
    EDITOR_SEO: editor.seoName, EDITOR_NAME: editor.name, EDITOR_FILE: editor.github[0].split('/').pop(),
  });
}
for (const [k, v] of Object.entries(out)) console.log(`${k}=${q(v)}`);
