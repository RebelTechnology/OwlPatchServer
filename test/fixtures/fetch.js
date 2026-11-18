#!/usr/bin/env node
'use strict';
// Snapshots public API responses and live page markup from https://www.rebeltech.org
// into test/fixtures/. Unauthenticated GET only, one request at a time, at most one
// per second, no credentials, no other method. Run once; the output is committed.
//
//   node test/fixtures/fetch.js [--api-only|--pages-only]
//
// What it saves (see test/README.md):
//   api/*.json        API responses; test/fixtures/manifest.json maps request -> file
//   live/*.html       live page markup, for reference
//
// The live /api/patches list returns every patch. The snapshot keeps only the
// selected patches (about 20, covering every compilation type) so it stays small;
// the authors and tags lists are kept whole unless they exceed MAX_LIST_BYTES.

const https = require('https');
const fs = require('fs');
const path = require('path');

const BASE = 'https://www.rebeltech.org';
const DIR = __dirname;
const API_DIR = path.join(DIR, 'api');
const LIVE_DIR = path.join(DIR, 'live');
const MANIFEST = path.join(DIR, 'manifest.json');

const TYPES = ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul', 'maximilian'];
const PER_TYPE = 2;          // patches per compilation type
const MAX_DETAIL_SCAN = 400; // most detail requests spent looking for types
const MAX_FILE_BYTES = 400 * 1024;
const MIN_GAP_MS = 1100;     // one request per second at most
const RETRIES = 5;

const args = process.argv.slice(2);
const doApi = !args.includes('--pages-only');
const doPages = !args.includes('--api-only');

let lastRequest = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(urlPath) {
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const wait = lastRequest + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    if (attempt > 0) await sleep(attempt * 10000);
    lastRequest = Date.now();
    const res = await new Promise((resolve, reject) => {
      const req = https.request(BASE + urlPath, { method: 'GET', timeout: 60000,
        headers: { 'User-Agent': 'OwlPatchLibrary-fixtures/1 (GET only)', Accept: '*/*' } }, r => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end();
    }).catch(e => ({ status: 0, error: e.message, body: Buffer.alloc(0) }));
    lastRequest = Date.now();
    if (res.status === 503 || res.status === 0 || res.status === 429) {
      console.error(`${urlPath}: ${res.status || res.error}, retry ${attempt + 1}/${RETRIES}`);
      continue;
    }
    return res;
  }
  throw new Error(`giving up on ${urlPath}`);
}

const manifest = { fetchedFrom: BASE, entries: [] };
if (fs.existsSync(MANIFEST)) {
  try { Object.assign(manifest, JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))); } catch (e) { /* start over */ }
}

function record(request, file, status, kind) {
  manifest.entries = manifest.entries.filter(e => e.request !== request);
  manifest.entries.push({ request, file, status, kind, fetchedAt: new Date().toISOString().slice(0, 10) });
}

function save(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (buf.length > MAX_FILE_BYTES) throw new Error(`${name} is ${buf.length} bytes, over the fixture limit`);
  fs.writeFileSync(path.join(dir, name), buf);
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';

async function getJson(urlPath) {
  const res = await get(urlPath);
  if (res.status !== 200) throw new Error(`${urlPath}: HTTP ${res.status}`);
  return JSON.parse(res.body.toString('utf8'));
}

function interesting(name) {
  // spaces, quotes, non-ASCII, other punctuation in a name
  return /[^A-Za-z0-9_-]/.test(name || '');
}

async function fetchApi() {
  const list = await getJson('/api/patches/');
  const all = list.result;
  console.error(`live list: ${all.length} patches`);
  const publicPatches = all.filter(p => p.published !== false);

  // Look at details until every compilation type is covered.
  const byType = {};
  const details = {};
  const chosen = [];
  let scanned = 0;
  const wanted = () => TYPES.some(t => (byType[t] || []).length < PER_TYPE);
  const order = publicPatches.slice().sort((a, b) => (b.creationTimeUtc || 0) - (a.creationTimeUtc || 0));
  // Spread the scan over the whole list: newest first, then every 7th, then the rest.
  const scanOrder = order.filter((_, i) => i < 40).concat(order.filter((_, i) => i >= 40 && i % 7 === 0),
    order.filter((_, i) => i >= 40 && i % 7 !== 0));
  let multi = null, odd = null;
  for (const p of scanOrder) {
    if (scanned >= MAX_DETAIL_SCAN || (!wanted() && multi && odd)) break;
    scanned++;
    let d;
    try { d = (await getJson('/api/patch/?seoName=' + encodeURIComponent(p.seoName))).result; } catch (e) { console.error(e.message); continue; }
    const t = d.compilationType;
    const files = (d.github || []).length + (d.files || []).length;
    const want = (TYPES.includes(t) && (byType[t] || []).length < PER_TYPE);
    const isMulti = !multi && files > 1;
    const isOdd = !odd && interesting(p.name);
    if (want || isMulti || isOdd) {
      details[p.seoName] = d;
      chosen.push(p);
      if (want) (byType[t] = byType[t] || []).push(p.seoName);
      if (isMulti) multi = p.seoName;
      if (isOdd) odd = p.seoName;
    }
  }
  console.error('types:', JSON.stringify(Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, v.length]))),
    'multi-file:', multi, 'odd name:', odd, 'detail requests:', scanned);

  // Pad with the most starred, then the newest, up to 20 (authors with several patches help the by-author list).
  const have = new Set(chosen.map(p => p.seoName));
  const stars = p => (p.starList || []).length;
  const pad = publicPatches.slice().sort((a, b) => stars(b) - stars(a)).slice(0, 4)
    .concat(order.slice(0, 4), publicPatches.filter(p => (p.downloadCount || 0) > 0).slice(0, 2));
  for (const p of pad) {
    if (chosen.length >= 20) break;
    if (have.has(p.seoName)) continue;
    have.add(p.seoName);
    chosen.push(p);
  }
  for (const p of chosen) {
    if (!details[p.seoName]) {
      details[p.seoName] = (await getJson('/api/patch/?seoName=' + encodeURIComponent(p.seoName))).result;
    }
  }

  const seoNames = new Set(chosen.map(p => p.seoName));
  const keep = all.filter(p => seoNames.has(p.seoName));
  save(API_DIR, 'patches.json', JSON.stringify({ ...list, count: keep.length, result: keep }, null, 1) + '\n');
  record('/api/patches/', 'api/patches.json', 200, 'list (snapshot subset of the live list)');

  // The list filtered by author, for the two most common authors in the selection.
  const authorCounts = {};
  for (const p of keep) { const n = p.author && p.author.name; if (n) authorCounts[n] = (authorCounts[n] || 0) + 1; }
  const authors = Object.keys(authorCounts).sort((a, b) => authorCounts[b] - authorCounts[a]).slice(0, 2);
  for (const name of authors) {
    const q = '/api/patches/?author.name=' + encodeURIComponent(name);
    const r = await getJson(q);
    const sub = { ...r, result: r.result.filter(p => seoNames.has(p.seoName)) };
    sub.count = sub.result.length;
    save(API_DIR, `patches-by-author-${slug(name)}.json`, JSON.stringify(sub, null, 1) + '\n');
    record(q, `api/patches-by-author-${slug(name)}.json`, 200, 'list by author (subset)');
  }

  for (const p of chosen) {
    const d = details[p.seoName];
    const file = `patch-${slug(p.seoName)}.json`;
    const q = '/api/patch/?seoName=' + encodeURIComponent(p.seoName);
    save(API_DIR, file, JSON.stringify({ success: true, result: d }, null, 1) + '\n');
    record(q, 'api/' + file, 200, 'patch detail, ' + d.compilationType);
  }

  for (const [name, route] of [['authors', '/api/authors/'], ['tags', '/api/tags/']]) {
    const r = await getJson(route);
    save(API_DIR, name + '.json', JSON.stringify(r, null, 1) + '\n');
    record(route, `api/${name}.json`, 200, name + ' list');
  }

  // A request for a patch that does not exist, for the not-found path.
  const miss = await get('/api/patch/?seoName=no-such-patch-fixture');
  save(API_DIR, 'patch-not-found.json', miss.body);
  record('/api/patch/?seoName=no-such-patch-fixture', 'api/patch-not-found.json', miss.status, 'patch detail, not found');
  manifest.chosen = { byType, multiFile: multi, oddName: odd, authors };
}

async function fetchPages() {
  const pages = [['/patch-library/patches/latest/', 'patches-latest.html'], ['/patch-library/device/', 'device.html']];
  let seo = null;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(API_DIR, 'patches.json'), 'utf8'));
    seo = (m.result.find(p => (p.starList || []).length) || m.result[0]).seoName;
  } catch (e) { /* api part not run yet */ }
  if (seo) pages.push(['/patch-library/patch/' + seo + '/', 'patch.html']);
  for (const [p, name] of pages) {
    const res = await get(p);
    if (res.status !== 200) throw new Error(`${p}: HTTP ${res.status}`);
    fs.mkdirSync(LIVE_DIR, { recursive: true });
    fs.writeFileSync(path.join(LIVE_DIR, name), res.body);
    record(p, 'live/' + name, 200, 'live page markup');
  }
}

(async () => {
  if (doApi) await fetchApi();
  if (doPages) await fetchPages();
  manifest.entries.sort((a, b) => a.request.localeCompare(b.request));
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + '\n');
  console.error(`manifest: ${manifest.entries.length} entries`);
})().catch(e => { console.error(e.message); process.exit(1); });
