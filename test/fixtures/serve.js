#!/usr/bin/env node
'use strict';
// Read-only mock of the /api routes, serving test/fixtures/api via manifest.json.
// GET and HEAD only (405 otherwise); requests not in the manifest get 404.
// Bound to 127.0.0.1, no dependencies.
//
//   node test/fixtures/serve.js <port>
//
// Query strings match when they hold the same parameters, in any order. A trailing
// slash on the path is ignored (/api/patches and /api/patches/ are the same request).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const DIR = __dirname;

function key(rawUrl) {
  const u = new URL(rawUrl, 'http://localhost');
  const p = u.pathname.replace(/\/+$/, '') || '/';
  const q = Array.from(u.searchParams.entries()).map(([k, v]) => k + '=' + v).sort().join('&');
  return q ? p + '?' + q : p;
}

function load() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
  const routes = new Map();
  for (const e of manifest.entries) {
    if (e.request.startsWith('/api/')) routes.set(key(e.request), e);
  }
  return routes;
}

function createServer() {
  const routes = load();
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, message: 'Method not allowed.', status: 405 }));
    }
    const entry = routes.get(key(req.url));
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, message: 'Not in the fixtures: ' + req.url, status: 404 }));
    }
    const body = fs.readFileSync(path.join(DIR, entry.file));
    res.writeHead(entry.status || 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Access-Control-Allow-Origin': '*',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

module.exports = { createServer, key };

if (require.main === module) {
  const port = parseInt(process.argv[2], 10);
  if (!(port > 0 && port < 65536)) {
    console.error('usage: node serve.js <port>');
    process.exit(2);
  }
  const server = createServer();
  server.listen(port, '127.0.0.1', () => console.log('fixture mock listening on http://127.0.0.1:' + port));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
