'use strict';

// A stand-in for the pd-editor's pdlang compile service (pd-editor packages/compile-service README, its wire
// format), for ci/full.d/75-compile-proxy.sh. It keeps the service's own front checks, so the proxy is tested
// against what the real one refuses: the Host must be 127.0.0.1 or localhost (403 bad-host), POST /compile takes
// application/json only (415), at most --max-body bytes (413), and other paths and methods are 404 / 405. A
// compile "succeeds" with a fixed module and `key` = the sha256 of the bytes it received, so the flow can see the
// body arrived unchanged. GET /__last shows the headers of the last request (to see that no cookie arrives).
// Binds 127.0.0.1 only.
//
//   node test/compile-proxy/stub-service.js --port <port> [--max-body <bytes>]

const crypto = require('crypto');
const http = require('http');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : fallback;
};
const port = Number(arg('port'));
const maxBody = Number(arg('max-body', String(4 * 1024 * 1024)));
if (!Number.isInteger(port)) {
  console.error('usage: node test/compile-proxy/stub-service.js --port <port> [--max-body <bytes>]');
  process.exit(2);
}

const WASM = Buffer.from([ 0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00 ]);
let last = null;

const send = (res, status, body, headers = {}) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(text),
    'set-cookie': 'stub=1; Path=/',
    ...headers,
  });
  res.end(text);
};
const error = (res, status, code, message, headers) => send(res, status, { error: { code, message } }, headers);

const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/__last') {
    return send(res, 200, last);
  }
  last = { method: req.method, path, headers: req.headers };
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    req.resume();
    return error(res, 403, 'bad-host', 'the Host header must name 127.0.0.1 or localhost');
  }
  if (path === '/health') {
    req.resume();
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return error(res, 405, 'method-not-allowed', 'use GET', { allow: 'GET, HEAD' });
    }
    return send(res, 200, {
      ok: true,
      service: 'pd-editor-compile-service',
      pdlang: { version: 'pdlang version 0.0.0-stub', commit: 'unknown' },
      limits: { maxBodyBytes: maxBody },
    });
  }
  if (path !== '/compile') {
    req.resume();
    return error(res, 404, 'not-found', 'not found');
  }
  if (req.method !== 'POST') {
    req.resume();
    return error(res, 405, 'method-not-allowed', 'use POST', { allow: 'POST' });
  }
  if (!/^application\/json(;|$)/i.test(String(req.headers['content-type'] || ''))) {
    req.resume();
    return error(res, 415, 'unsupported-media-type', 'the content type must be application/json');
  }
  const chunks = [];
  let size = 0;
  let refused = false;
  req.on('data', chunk => {
    size += chunk.length;
    if (size > maxBody && !refused) {
      refused = true;
      error(res, 413, 'too-large', `the request body is larger than ${maxBody} bytes`);
    }
    if (!refused) {
      chunks.push(chunk);
    }
  });
  req.on('end', () => {
    if (refused) {
      return;
    }
    const body = Buffer.concat(chunks);
    let request;
    try {
      request = JSON.parse(body.toString('utf8'));
    } catch (e) {
      return error(res, 400, 'invalid-json', 'the body is not JSON');
    }
    if (!request || typeof request.main !== 'string' || !Array.isArray(request.files)) {
      return error(res, 400, 'invalid-request', 'main and files are required');
    }
    send(res, 200, {
      ok: true,
      wasm: WASM.toString('base64'),
      wasmSha256: crypto.createHash('sha256').update(WASM).digest('hex'),
      diagnostics: [],
      log: '',
      cached: false,
      key: crypto.createHash('sha256').update(body).digest('hex'),
      pdlang: { version: 'pdlang version 0.0.0-stub', commit: 'unknown' },
    });
  });
});

server.listen(port, '127.0.0.1', () => process.stdout.write(`LISTENING ${port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
