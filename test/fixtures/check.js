#!/usr/bin/env node
'use strict';
// Checks the fixtures (run by ci/quick.d/20-fixtures.sh), for the real API snapshot
// (test/fixtures/api, live/) and the synthetic set (test/fixtures/synthetic): each manifest
// matches the files on disk, JSON parses, every compilation type is present, every listed
// patch has a detail, no file is over 1 MB, and the mock server answers manifest requests
// and refuses everything but GET and HEAD.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { createServer } = require('./serve');

const DIR = __dirname;
const TYPES = ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul', 'maximilian'];
const errors = [];
const fail = msg => errors.push(msg);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

for (const f of walk(DIR)) {
  if (fs.statSync(f).size > 1024 * 1024) fail(`${path.relative(DIR, f)} is over 1 MB`);
}

// The API snapshot is pending while the live API is unavailable (fetch.js could not
// reach it): its API content checks are then skipped. Run `node test/fixtures/fetch.js`.
const pending = !fs.existsSync(path.join(DIR, 'api/patches.json'));

// One fixture set: its manifest, the subdirectories it owns, and whether its API content
// (types, list, details) is checked.
function checkSet(label, dir, subdirs, checkApi, minListed) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const files = new Set();
  const seen = new Set();
  for (const e of manifest.entries) {
    if (seen.has(e.request)) fail(`${label}: duplicate manifest request ${e.request}`);
    seen.add(e.request);
    if (!e.fetchedAt || !/^\d{4}-\d{2}-\d{2}$/.test(e.fetchedAt)) fail(`${label}: no fetchedAt date for ${e.request}`);
    const f = path.join(dir, e.file);
    files.add(path.resolve(f));
    if (!fs.existsSync(f)) { fail(`${label}: ${e.request}: file ${e.file} missing`); continue; }
    if (e.file.endsWith('.json')) {
      try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { fail(`${label}: ${e.file}: invalid JSON (${err.message})`); }
    }
  }
  for (const sub of subdirs) {
    const d = path.join(dir, sub);
    if (!fs.existsSync(d)) { if (checkApi || sub !== 'api') fail(`${label}: missing directory ${sub}`); continue; }
    for (const f of walk(d)) {
      if (!files.has(path.resolve(f))) fail(`${label}: ${path.relative(dir, f)} is not in the manifest`);
    }
  }
  const present = new Set();
  if (!checkApi) return { manifest, present };
  for (const e of manifest.entries) {
    if (!e.request.startsWith('/api/patch/?') || e.status !== 200) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, e.file), 'utf8')).result;
      if (d && d.compilationType) present.add(d.compilationType);
    } catch (err) { /* reported above */ }
  }
  for (const t of TYPES) if (!present.has(t)) fail(`${label}: no patch with compilationType ${t}`);
  let listed = [];
  try {
    listed = JSON.parse(fs.readFileSync(path.join(dir, 'api/patches.json'), 'utf8')).result;
    if (listed.length < minListed) fail(`${label}: patch list has only ${listed.length} patches`);
  } catch (err) { fail(`${label}: api/patches.json unreadable`); }
  for (const p of listed) {
    if (!manifest.entries.some(e => e.request === '/api/patch/?seoName=' + encodeURIComponent(p.seoName))) {
      fail(`${label}: listed patch has no detail fixture: ${p.seoName}`);
    }
  }
  return { manifest, present };
}

if (pending) {
  console.log('SKIP: API snapshot not fetched yet (api/patches.json missing); run node test/fixtures/fetch.js');
}
const snapshot = checkSet('snapshot', DIR, ['api', 'live'], !pending, 15);
const synthetic = checkSet('synthetic', path.join(DIR, 'synthetic'), ['api', 'sources', 'builds'], true, 8);
if (!synthetic.manifest.synthetic) fail('synthetic/manifest.json is not marked "synthetic": true');
// The Pd editor route's smoke and visual view (test/smoke-spa.sh, test/visual.sh) open a stored Pd patch.
if (!synthetic.manifest.entries.some(e => /^\/api\/patch\/[^/?]+\/files\/[^/]+\.pd$/.test(e.request) && e.etag)) {
  fail('synthetic: no stored .pd patch file with an ETag (the editor route needs one)');
}
if (snapshot.manifest.synthetic) fail('manifest.json (the live snapshot) is marked synthetic');

function request(port, method, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], etag: res.headers.etag,
        body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function checkServer(set, expectedSet) {
  const server = createServer(set);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { address, port } = server.address();
  const label = `mock (${set})`;
  if (address !== '127.0.0.1') fail(`${label}: bound to ${address}`);
  if (server.fixtureSet !== expectedSet) fail(`${label}: serves ${server.fixtureSet}, expected ${expectedSet}`);
  const dir = expectedSet === 'synthetic' ? path.join(DIR, 'synthetic') : DIR;
  try {
    const first = server.manifest.entries.find(e => e.request === '/api/patches/');
    if (!first) { fail(`${label}: /api/patches/ is not in the manifest`); return; }
    const ok = await request(port, 'GET', first.request);
    const expected = JSON.parse(fs.readFileSync(path.join(dir, first.file), 'utf8'));
    if (ok.status !== 200 || JSON.stringify(JSON.parse(ok.body)) !== JSON.stringify(expected)) fail(`${label}: GET /api/patches/ did not return the fixture`);
    const noSlash = await request(port, 'GET', '/api/patches');
    if (noSlash.status !== 200) fail(`${label}: GET /api/patches (no slash) gave ${noSlash.status}`);
    const head = await request(port, 'HEAD', first.request);
    if (head.status !== 200 || head.body !== '') fail(`${label}: HEAD /api/patches/ gave ${head.status}`);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const r = await request(port, m, first.request);
      if (r.status !== 405) fail(`${label}: ${m} gave ${r.status}, expected 405`);
    }
    const miss = await request(port, 'GET', '/api/not-in-the-manifest');
    if (miss.status !== 404) fail(`${label}: unknown request gave ${miss.status}, expected 404`);
    // Non-JSON entries keep their content type; the SPA's cachebust parameter is ignored.
    const build = server.manifest.entries.find(e => e.request.startsWith('/api/builds/'));
    if (build) {
      const r = await request(port, 'GET', build.request.replace('?', '?cachebust=123&'));
      if (r.status !== 200 || !/javascript/.test(r.type || '')) fail(`${label}: ${build.request} with cachebust gave ${r.status} ${r.type}`);
    }
    const source = server.manifest.entries.find(e => e.request.startsWith('/wp-content/uploads/patch-files/'));
    if (source) {
      const r = await request(port, 'GET', source.request);
      if (r.status !== 200 || !/^text\/plain/.test(r.type || '')) fail(`${label}: ${source.request} gave ${r.status} ${r.type}`);
    }
    // A stored patch file (GET /api/patch/:id/files/:name) answers with the API's strong ETag, the sha256 of its
    // bytes, which the Pd editor's host needs to open it.
    for (const e of server.manifest.entries.filter(x => /^\/api\/patch\/[^/?]+\/files\//.test(x.request))) {
      const r = await request(port, 'GET', e.request);
      const want = `"${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, e.file))).digest('hex')}"`;
      if (r.status !== 200 || r.etag !== want) fail(`${label}: ${e.request} gave ${r.status} with ETag ${r.etag}, expected ${want}`);
    }
  } finally {
    server.close();
  }
}

(async () => {
  await checkServer('synthetic', 'synthetic');
  await checkServer('auto', pending ? 'synthetic' : 'snapshot');
  if (!pending) await checkServer('snapshot', 'snapshot');
})().catch(e => fail('mock server check: ' + e.message)).then(() => {
  if (errors.length) {
    console.log('fixtures check failed:');
    errors.forEach(e => console.log('  ' + e));
    process.exit(1);
  }
  const types = s => Array.from(s.present).sort().join(' ') || 'none';
  console.log(`fixtures ok: snapshot ${snapshot.manifest.entries.length} manifest entries (types: ${types(snapshot)}), ` +
    `synthetic ${synthetic.manifest.entries.length} (types: ${types(synthetic)})`);
});
