#!/usr/bin/env node
'use strict';
// Read-only mock of the /api routes (and of the uploaded patch sources under
// /wp-content/uploads/patch-files/), serving a fixture set via its manifest.json.
// GET and HEAD only (405 otherwise); requests not in the manifest get 404.
// Bound to 127.0.0.1, no dependencies.
//
//   node test/fixtures/serve.js <port> [snapshot|synthetic|auto]
//
// The fixture set: `snapshot` is the real API snapshot (test/fixtures/api, written by
// fetch.js); `synthetic` is test/fixtures/synthetic (made-up patches, see its README).
// `auto` (the default, or $OWL_FIXTURES) serves the snapshot when it exists and the
// synthetic set otherwise.
//
// Query strings match when they hold the same parameters, in any order; the SPA's
// `cachebust` parameter is ignored. A trailing slash on the path is ignored
// (/api/patches and /api/patches/ are the same request).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const DIR = __dirname;
const SETS = { snapshot: DIR, synthetic: path.join(DIR, 'synthetic') };
const IGNORED_PARAMS = ['cachebust'];
const SERVED_PREFIXES = ['/api/', '/wp-content/uploads/patch-files/'];

function key(rawUrl) {
  const u = new URL(rawUrl, 'http://localhost');
  let p = u.pathname;
  try { p = decodeURIComponent(p); } catch (e) { /* malformed escape: match it as it is */ }
  p = p.replace(/\/+$/, '') || '/';
  const q = Array.from(u.searchParams.entries()).filter(([k]) => !IGNORED_PARAMS.includes(k))
    .map(([k, v]) => k + '=' + v).sort().join('&');
  return q ? p + '?' + q : p;
}

function chooseSet(set = process.env.OWL_FIXTURES || 'auto') {
  if (set === 'auto') return fs.existsSync(path.join(DIR, 'api/patches.json')) ? 'snapshot' : 'synthetic';
  if (!SETS[set]) throw new Error('unknown fixture set ' + set + ' (snapshot, synthetic or auto)');
  return set;
}

function load(set) {
  const dir = SETS[set];
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const routes = new Map();
  for (const e of manifest.entries) {
    if (SERVED_PREFIXES.some(p => e.request.startsWith(p))) routes.set(key(e.request), e);
  }
  return { dir, manifest, routes };
}

// A request handler over one fixture set: handler(req, res) answers every request.
function createHandler(set) {
  const name = chooseSet(set);
  const { dir, manifest, routes } = load(name);
  const handler = (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, message: 'Method not allowed.', status: 405 }));
    }
    const entry = routes.get(key(req.url));
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, message: 'Not in the fixtures: ' + req.url, status: 404 }));
    }
    const body = fs.readFileSync(path.join(dir, entry.file));
    const headers = {
      'Content-Type': entry.contentType || 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Access-Control-Allow-Origin': '*',
    };
    // A stored patch file carries the API's strong ETag (GET /api/patch/:id/files/:name).
    if (entry.etag) headers.ETag = entry.etag;
    res.writeHead(entry.status || 200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  handler.set = name;
  handler.manifest = manifest;
  handler.dir = dir;
  return handler;
}

function createServer(set) {
  const handler = createHandler(set);
  const server = http.createServer(handler);
  server.fixtureSet = handler.set;
  server.manifest = handler.manifest;
  return server;
}

module.exports = { createServer, createHandler, chooseSet, key };

if (require.main === module) {
  const port = parseInt(process.argv[2], 10);
  if (!(port > 0 && port < 65536)) {
    console.error('usage: node serve.js <port> [snapshot|synthetic|auto]');
    process.exit(2);
  }
  const server = createServer(process.argv[3]);
  server.listen(port, '127.0.0.1', () =>
    console.log(`fixture mock (${server.fixtureSet} fixtures) listening on http://127.0.0.1:${port}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
