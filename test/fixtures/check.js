#!/usr/bin/env node
'use strict';
// Checks the fixtures (run by ci/quick.d/20-fixtures.sh): the manifest matches the
// files on disk, JSON parses, every compilation type is present, no file is over
// 1 MB, and the mock server answers a manifest request and refuses POST.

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

const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const files = new Set();
const pending = !fs.existsSync(path.join(DIR, 'api/patches.json'));
const seen = new Set();
for (const e of manifest.entries) {
  if (seen.has(e.request)) fail('duplicate manifest request ' + e.request);
  seen.add(e.request);
  if (!e.fetchedAt || !/^\d{4}-\d{2}-\d{2}$/.test(e.fetchedAt)) fail('no fetchedAt date for ' + e.request);
  const f = path.join(DIR, e.file);
  files.add(path.resolve(f));
  if (!fs.existsSync(f)) { fail(`${e.request}: file ${e.file} missing`); continue; }
  if (e.file.endsWith('.json')) {
    try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { fail(`${e.file}: invalid JSON (${err.message})`); }
  }
}
for (const sub of ['api', 'live']) {
  const d = path.join(DIR, sub);
  if (!fs.existsSync(d)) { if (!(pending && sub === 'api')) fail('missing directory ' + sub); continue; }
  for (const f of walk(d)) {
    if (!files.has(path.resolve(f))) fail(`${path.relative(DIR, f)} is not in the manifest`);
  }
}
for (const f of walk(DIR)) {
  if (fs.statSync(f).size > 1024 * 1024) fail(`${path.relative(DIR, f)} is over 1 MB`);
}

// Compilation types in the patch details.
const present = new Set();
let listed = [];
for (const e of manifest.entries) {
  if (!e.request.startsWith('/api/patch/?') || e.status !== 200) continue;
  try {
    const d = JSON.parse(fs.readFileSync(path.join(DIR, e.file), 'utf8')).result;
    if (d && d.compilationType) present.add(d.compilationType);
  } catch (err) { /* reported above */ }
}
// The API snapshot is pending while the live API is unavailable (fetch.js could not
// reach it): the check then says so and skips the API content checks. Remove the
// pending marker by running `node test/fixtures/fetch.js`.
if (pending) {
  console.log('SKIP: API snapshot not fetched yet (api/patches.json missing); run node test/fixtures/fetch.js');
}
if (!pending) for (const t of TYPES) if (!present.has(t)) fail('no patch with compilationType ' + t);
if (!pending) try {
  listed = JSON.parse(fs.readFileSync(path.join(DIR, 'api/patches.json'), 'utf8')).result;
  if (listed.length < 15) fail('patch list has only ' + listed.length + ' patches');
} catch (err) { fail('api/patches.json unreadable'); }
for (const p of listed) {  // empty while pending
  if (!manifest.entries.some(e => e.request === '/api/patch/?seoName=' + encodeURIComponent(p.seoName))) {
    fail('listed patch has no detail fixture: ' + p.seoName);
  }
}

function request(port, method, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function checkServer() {
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { address, port } = server.address();
  if (address !== '127.0.0.1') fail('mock server bound to ' + address);
  try {
    const first = manifest.entries.find(e => e.request === '/api/patches/');
    if (!first) {
      if (!pending) fail('/api/patches/ is not in the manifest');
      for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
        const r = await request(port, m, '/api/patches/');
        if (r.status !== 405) fail(`${m} gave ${r.status}, expected 405`);
      }
      const miss = await request(port, 'GET', '/api/patches/');
      if (miss.status !== 404) fail('request not in the manifest gave ' + miss.status + ', expected 404');
      return;
    }
    const ok = await request(port, 'GET', first.request);
    const expected = JSON.parse(fs.readFileSync(path.join(DIR, first.file), 'utf8'));
    if (ok.status !== 200 || JSON.stringify(JSON.parse(ok.body)) !== JSON.stringify(expected)) fail('GET /api/patches/ did not return the fixture');
    const noSlash = await request(port, 'GET', '/api/patches');
    if (noSlash.status !== 200) fail('GET /api/patches (no slash) gave ' + noSlash.status);
    const head = await request(port, 'HEAD', first.request);
    if (head.status !== 200 || head.body !== '') fail('HEAD /api/patches/ gave ' + head.status);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const r = await request(port, m, first.request);
      if (r.status !== 405) fail(`${m} gave ${r.status}, expected 405`);
    }
    const miss = await request(port, 'GET', '/api/not-in-the-manifest');
    if (miss.status !== 404) fail('unknown request gave ' + miss.status + ', expected 404');
  } finally {
    server.close();
  }
}

checkServer().catch(e => fail('mock server check: ' + e.message)).then(() => {
  if (errors.length) {
    console.log('fixtures check failed:');
    errors.forEach(e => console.log('  ' + e));
    process.exit(1);
  }
  console.log(`fixtures ok (${manifest.entries.length} manifest entries, types: ${Array.from(present).sort().join(' ')})`);
});
