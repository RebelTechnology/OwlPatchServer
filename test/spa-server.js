#!/usr/bin/env node
'use strict';
// Serves the built SPA (spa/dist) at / next to the fixture mock of /api, for the browser checks.
// Binds 127.0.0.1; GET and HEAD only (except POST /api/logout, stubbed). No dependencies.
//
//   node test/spa-server.js [--port N] [--port-file FILE] [--fixtures snapshot|synthetic|auto] [--dist DIR]
//
// --port 0 (the default) picks a free port; the port is printed and, with --port-file,
// written to FILE once the server listens.
//
// Routes:
//   /api/me                              "not logged in" ({ loggedIn: false }); the SPA calls it on
//                                        load (there is no OIDC provider here)
//   /api/me with the cookie mock_user=1  a signed-in user, and /api/me/devices (GET, POST, DELETE) as an
//                                        in-memory list that starts with two devices (for the Play tab)
//   /api/logout (POST)                   204, the session-end stub
//   /api/login*                          the OIDC chooser targets; not exercised headless, answered
//                                        with 204 so a stray navigation does not 404
//   /api/*, /wp-content/uploads/patch-files/*   the fixture mock (test/fixtures/serve.js)
//   /*                                   files from dist; any other path gets index.html (the SPA's
//                                        routes, which now live at /), like the new site

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { createHandler } = require('./fixtures/serve');

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const port = parseInt(opt('port', '0'), 10);
const portFile = opt('port-file', null);
const dist = path.resolve(opt('dist', path.join(__dirname, '../spa/dist')));
const BASE = '/';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.mp3': 'audio/mpeg',
};

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error(`no ${dist}/index.html: build the SPA first (cd spa && npm run build)`);
  process.exit(2);
}
const mock = createHandler(opt('fixtures', undefined));

function sendFile(res, file, head) {
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length });
  res.end(head ? undefined : body);
}

const devices = [
  { id: 'dev1', key: 'port:OWL-MIDI-1', name: 'OWL-MIDI-1', firmware: 'OWL Modular v21.2', createdAt: '2026-01-01T00:00:00.000Z', lastConnectedAt: '2026-01-02T00:00:00.000Z' },
  { id: 'dev2', key: 'port:OWL-MIDI-2', name: 'OWL-MIDI-2', createdAt: '2026-01-01T00:00:00.000Z', lastConnectedAt: '2026-01-01T00:00:00.000Z' },
];

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  // The current user: no OIDC provider here, so always "not logged in".
  const signedIn = /(^|;\s*)mock_user=1(;|$)/.test(req.headers.cookie || '');
  if (p === '/api/me') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(signedIn
      ? { loggedIn: true, id: 'u1', wpUserId: 7, displayName: 'Mock User', isAdmin: false }
      : { loggedIn: false }));
  }
  // The user's devices, for the signed-in mock user only.
  const device = p.match(/^\/api\/me\/devices(?:\/([^/]+))?$/);
  if (device) {
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied.' });
    if (req.method === 'GET' && !device[1]) {
      return json(200, { success: true, result: devices });
    }
    if (req.method === 'POST' && !device[1]) {
      let body = '';
      req.on('data', d => { body += d; });
      return req.on('end', () => {
        let data;
        try { data = JSON.parse(body); } catch (e) { return json(400, { success: false, message: 'Bad JSON.' }); }
        const found = devices.find(d => d.name === data.name);
        const now = new Date().toISOString();
        if (found) return json(200, { success: true, result: Object.assign(found, data, { lastConnectedAt: now }) });
        const created = Object.assign({ id: 'dev' + (devices.length + 1), key: 'port:' + data.name, createdAt: now, lastConnectedAt: now }, data);
        devices.unshift(created);
        return json(201, { success: true, result: created });
      });
    }
    if (req.method === 'DELETE' && device[1]) {
      const i = devices.findIndex(d => d.id === device[1]);
      if (i < 0) return json(404, { success: false, message: 'Device not found.' });
      devices.splice(i, 1);
      return json(200, { success: true });
    }
    res.writeHead(405);
    return res.end();
  }
  // Session end: a 204 stub. POST only, like the real endpoint.
  if (p === '/api/logout') {
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' });
      return res.end();
    }
    res.writeHead(204);
    return res.end();
  }
  // The OIDC chooser targets. Not exercised in the headless smoke; answer 204 so a stray
  // navigation does not 404 (a real login redirects to the provider).
  if (p === '/api/login' || p === '/api/login/callback') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  if (p === '/api' || p.startsWith('/api/') || p.startsWith('/wp-content/uploads/patch-files/')) {
    return mock(req, res);
  }
  let rel;
  try { rel = decodeURIComponent(p.replace(/^\//, '')); } catch (e) { rel = ''; }
  const file = path.resolve(dist, rel);
  if (rel && file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    return sendFile(res, file, req.method === 'HEAD');
  }
  // A missing asset is a 404; any other path is one of the SPA's routes (served at /).
  if (/^(assets|site|audio)\//.test(rel) || path.extname(rel) && !/\.html?$/.test(rel)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found: ' + p);
  }
  return sendFile(res, path.join(dist, 'index.html'), req.method === 'HEAD');
});

server.listen(port, '127.0.0.1', () => {
  const actual = server.address().port;
  if (portFile) fs.writeFileSync(portFile, String(actual) + '\n');
  console.log(`spa server (${mock.set} fixtures) on http://127.0.0.1:${actual}${BASE}`);
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
