'use strict';
// The PH3 preview front door: one origin that serves the built SPA (spa/dist) at /, proxies
// /api/<path> to the API as /<path>, and proxies /oidc/<path> to the mock OIDC provider as
// /<path>. This is what test/hw-sample.sh exposes over the tunnel and what ci/full.d/73-preview.sh
// points agent-browser at. Keeping the SPA, the API and the provider behind a single origin lets a
// remote browser (through the HTTPS tunnel) complete the whole login flow without ever reaching a
// loopback port directly, and lets the SPA call //<host>/api as it always does.
//
//   node test/preview-frontdoor.js <listen port> <api port> <oidc port> [--dist DIR]
//
// Binds 127.0.0.1 only. All methods pass through to /api and /oidc; static serving is GET/HEAD
// only. It is the same idea as test/flow-server.js with the extra /oidc proxy; it is a new file so
// it does not change the cycle-4 flow server.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const args = process.argv.slice(2);
const listen = Number(args[0]);
const apiPort = Number(args[1]);
const oidcPort = Number(args[2]);
const distArg = (() => {
  const i = args.indexOf('--dist');
  return i >= 0 && i + 1 < args.length ? args[i + 1] : path.join(__dirname, '../spa/dist');
})();
const dist = path.resolve(distArg);

if (!Number.isInteger(listen) || !Number.isInteger(apiPort) || !Number.isInteger(oidcPort)) {
  console.error('usage: node test/preview-frontdoor.js <listen port> <api port> <oidc port> [--dist DIR]');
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
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.mp3': 'audio/mpeg',
};

function sendFile(res, file, head) {
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
  });
  res.end(head ? undefined : body);
}

// Proxy everything under `prefix` to 127.0.0.1:<port>, as /<rest>. Every method and body streams.
function proxy(req, res, port, prefix) {
  const rest = req.url.slice(prefix.length) || '/';
  const upstream = http.request({
    host: '127.0.0.1', port, method: req.method, path: rest, headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('bad gateway\n');
  });
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;

  if (p === '/api' || p.startsWith('/api/')) {
    return proxy(req, res, apiPort, '/api');
  }
  if (p === '/oidc' || p.startsWith('/oidc/')) {
    return proxy(req, res, oidcPort, '/oidc');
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
  if (/^(assets|site|audio)\//.test(rel) || (path.extname(rel) && !/\.html?$/.test(rel))) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found: ' + p);
  }
  return sendFile(res, path.join(dist, 'index.html'), req.method === 'HEAD');
});

server.listen(listen, '127.0.0.1', () => process.stdout.write(`LISTENING ${server.address().port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
