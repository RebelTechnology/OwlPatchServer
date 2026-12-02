'use strict';

// Serves the built SPA (spa/dist) at / AND proxies /api/<path> to the real API as /<path>, from a
// single origin, the way nginx will on the new site (the SPA's API_END_POINT is always //<host>/api,
// so the page and the API must share an origin). This is the integrated browser flow's front door
// (test/smoke-flow.sh): the browser only ever talks to this one port.
//
//   node test/flow-server.js <listen port> <api port> [--dist DIR] [--pdlang DIR]
//
// Unlike test/spa-server.js it does not stub /api (it proxies to a running API, so login, sessions,
// uploads and so on are real) and unlike test/oidc/site-proxy.js it also serves the SPA's static
// files and index.html fallback. Binds 127.0.0.1 only. All HTTP methods pass through to the API;
// static serving is GET/HEAD only. /pdlang/<path> is served from --pdlang DIR (read at each request, so a
// check can add its stub artefact later) and is a 404 without the file: never the SPA's index.html, as in
// deploy/nginx/default.conf (docs/pd-editor-run.md 2.2).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const args = process.argv.slice(2);
const listen = Number(args[0]);
const target = Number(args[1]);
const distArg = (() => {
  const i = args.indexOf('--dist');
  return i >= 0 && i + 1 < args.length ? args[i + 1] : path.join(__dirname, '../spa/dist');
})();
const dist = path.resolve(distArg);
const pdlangDir = (() => {
  const i = args.indexOf('--pdlang');
  return i >= 0 && i + 1 < args.length ? path.resolve(args[i + 1]) : null;
})();

if (!Number.isInteger(listen) || !Number.isInteger(target)) {
  console.error('usage: node test/flow-server.js <listen port> <api port> [--dist DIR]');
  process.exit(2);
}
if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error(`no ${dist}/index.html: build the SPA first (cd spa && npm run build)`);
  process.exit(2);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm',
};

function sendFile(res, file, head) {
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
  });
  res.end(head ? undefined : body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;

  // /api/<path> -> the real API as /<path> (the API is mounted at the root behind the proxy, as
  // with nginx's `proxy_pass http://api/;`). Every method and body streams through.
  if (p === '/api' || p.startsWith('/api/')) {
    const upstream = http.request({
      host: '127.0.0.1',
      port: target,
      method: req.method,
      path: req.url.slice('/api'.length) || '/',
      headers: req.headers,
    }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('bad gateway\n');
    });
    req.pipe(upstream);
    return;
  }

  if (p.startsWith('/pdlang/')) {
    let sub;
    try { sub = decodeURIComponent(p.slice('/pdlang/'.length)); } catch (e) { sub = ''; }
    const f = pdlangDir && sub ? path.resolve(pdlangDir, sub) : null;
    if (f && f.startsWith(pdlangDir + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      return sendFile(res, f, req.method === 'HEAD');
    }
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    return res.end('not found: ' + p);
  }

  // Everything else is the SPA: a static file, or index.html for one of its client-side routes.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  let rel;
  try { rel = decodeURIComponent(p.replace(/^\//, '')); } catch (e) { rel = ''; }
  const file = path.resolve(dist, rel);
  if (rel && file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    return sendFile(res, file, req.method === 'HEAD');
  }
  // A missing asset is a 404; any other path is one of the SPA's routes (served at /).
  if (/^(assets|site|audio)\//.test(rel) || (path.extname(rel) && !/\.html?$/.test(rel))) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found: ' + p);
  }
  return sendFile(res, path.join(dist, 'index.html'), req.method === 'HEAD');
});

server.listen(listen, '127.0.0.1', () => process.stdout.write(`LISTENING ${server.address().port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
