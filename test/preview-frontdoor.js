'use strict';
// The preview front door: one origin that serves the built SPA (spa/dist) at /, proxies
// /api/<path> to the API as /<path>, and proxies /oidc/<path> to the mock OIDC provider as
// /<path>. This is what test/hw-sample.sh exposes over the tunnel and what ci/full.d/73-preview.sh
// points agent-browser at. Keeping the SPA, the API and the provider behind a single origin lets a
// remote browser (through the HTTPS tunnel) complete the whole login flow without ever reaching a
// loopback port directly, and lets the SPA call //<host>/api as it always does.
//
//   node test/preview-frontdoor.js <listen port> <api port> <oidc port> [--dist DIR]
//
// Binds 127.0.0.1 only (FRONTDOOR_HOST sets another address: bin/testserver's container binds 0.0.0.0 inside it
// and publishes the port on 127.0.0.1). All methods pass through to /api and /oidc; static serving is GET/HEAD
// only. It is the same idea as test/flow-server.js with the extra /oidc proxy; it is a new file so
// it does not change the cycle-4 flow server.

const http = require('http');
const fs = require('fs');
const zlib = require('zlib');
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
  '.wasm': 'application/wasm', '.o': 'application/octet-stream',
};

// /pdlang/ (the in-browser compiler, docs/pd-editor-run.md 2.2), as deploy/nginx/default.conf serves it:
// version.json never cached; pdlang.{wasm,js} under the 40-hex pdlang commit immutable; anything else 404, never
// the SPA's index.html. These answers carry the headers of deploy/nginx/security-headers.conf (copied here: the
// front door runs with only test/ mounted in pd-editor's owlps-local; ci/full.d/76-pdlang-serving.sh checks they
// match). The rest of the front door's answers carry none, as before.
const PDLANG_FILE = /^pdlang\/[0-9a-f]{40}\/pdlang\.(wasm|js)$/;
const PDLANG_TYPES = { '.wasm': 'application/wasm', '.js': 'text/javascript' };
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self), payment=()',
  'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000',
};

function sendFile(res, file, head, extra = {}) {
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
    ...extra,
  });
  res.end(head ? undefined : body);
}

const isFile = f => f.startsWith(dist + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile();
// Whether Accept-Encoding takes gzip: a "gzip" (or "*") entry whose q is not 0.
const acceptsGzip = req => String(req.headers['accept-encoding'] || '').split(',').some(entry => {
  const [ coding, ...params ] = entry.split(';').map(x => x.trim().toLowerCase());
  const q = params.find(x => x.startsWith('q='));
  return (coding === 'gzip' || coding === '*') && !(q && Number(q.slice(2)) === 0);
});

// rel: the decoded path below /pdlang/'s parent, e.g. "pdlang/version.json"; file: its resolved path in dist.
// A pdlang file with a .gz beside it is sent as nginx's `gzip_static always` + `gunzip on` send it (D37: the operator
// installs pdlang.wasm.gz only): the .gz with Content-Encoding: gzip when the client accepts gzip, else unpacked.
function sendPdlang(req, res, rel, file, head) {
  const found = isFile(file);
  if (found && rel === 'pdlang/version.json') {
    return sendFile(res, file, head, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
  }
  if (PDLANG_FILE.test(rel)) {
    const headers = { ...SECURITY_HEADERS, 'Content-Type': PDLANG_TYPES[path.extname(rel)], 'Cache-Control': IMMUTABLE };
    if (isFile(file + '.gz')) {
      const gz = fs.readFileSync(file + '.gz');
      const body = acceptsGzip(req) ? gz : zlib.gunzipSync(gz);
      res.writeHead(200, {
        ...headers, 'Content-Length': body.length, Vary: 'Accept-Encoding',
        ...(body === gz ? { 'Content-Encoding': 'gzip' } : {}),
      });
      return res.end(head ? undefined : body);
    }
    if (found) return sendFile(res, file, head, headers);
  }
  res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  return res.end(head ? undefined : 'not found\n');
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
  if (rel.startsWith('pdlang/')) {
    return sendPdlang(req, res, rel, file, req.method === 'HEAD');
  }
  if (rel && file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    return sendFile(res, file, req.method === 'HEAD');
  }
  if (/^(assets|site|audio)\//.test(rel) || (path.extname(rel) && !/\.html?$/.test(rel))) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found: ' + p);
  }
  return sendFile(res, path.join(dist, 'index.html'), req.method === 'HEAD');
});

server.listen(listen, process.env.FRONTDOOR_HOST || '127.0.0.1', () => process.stdout.write(`LISTENING ${server.address().port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
