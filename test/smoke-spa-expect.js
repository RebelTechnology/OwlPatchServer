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
const read = request => {
  const e = handler.manifest.entries.find(x => x.request === request);
  if (!e) throw new Error('not in the fixtures: ' + request);
  return JSON.parse(fs.readFileSync(path.join(handler.dir, e.file), 'utf8'));
};
const detail = seoName => read('/api/patch/?seoName=' + encodeURIComponent(seoName)).result;

const all = read('/api/patches/').result;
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
// description, author name, tags; case-insensitive substring).
const term = byTime[0].name.split(/\s+/).filter(w => w.length > 3).pop().toLowerCase();
const searchCount = pub.filter(p => [p.name, p.description, p.author.name].concat(p.tags || [])
  .some(s => s && s.toLowerCase().includes(term))).length;

// The patch page: a patch with a web build, for the preview; a multi-file patch; a Pd and a
// gen patch for the source views.
const details = pub.map(p => detail(p.seoName));
const pick = (label, test) => {
  const d = details.find(test);
  if (!d) throw new Error('no patch in the fixtures for ' + label);
  return d;
};
const web = pick('the preview', d => d.jsAvailable);
const multiFile = d => (d.github || []).length > 1;
const multi = details.find(d => multiFile(d) && /[^ -~]|["']/.test(d.name)) || pick('a multi-file source', multiFile);
const pd = pick('a Pd source', d => (d.github || []).some(u => /\.pd$/i.test(u)));
const gen = pick('a gen source', d => (d.github || []).some(u => /\.gendsp$/i.test(u)));
const priv = all.find(p => !p.published);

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
  WEB_SEO: web.seoName, WEB_NAME: web.name,
  WEB_PARAMS: (web.parameters || []).map(p => p.name).join('|'),
  WEB_FILE: web.github[0].split('/').pop(),
  MULTI_SEO: multi.seoName, MULTI_NAME: multi.name, MULTI_FILES: multi.github.map(u => u.split('/').pop()).join('|'),
  PD_SEO: pd.seoName, GEN_SEO: gen.seoName,
};
for (const [k, v] of Object.entries(out)) console.log(`${k}=${q(v)}`);
