'use strict';

/**
 * The signed-in proxy to the pd-editor's pdlang compile service (docs/api.md, "Compile proxy";
 * docs/pd-editor-integration.md section 4). The editor compiles in the browser through it: the service sends no
 * CORS headers, has no authentication and listens on 127.0.0.1 only, so the page reaches it same-origin, at
 * `/api/compile/`, and only with a session (the site offers no public compile service).
 *
 *   GET|HEAD /compile/health  ->  GET|HEAD <PDLANG_COMPILER_URL>/health
 *   POST     /compile/compile ->  POST     <PDLANG_COMPILER_URL>/compile
 *
 * Mounted in app.js before the body parsers: the body is read here, raw, only after the session check, up to the
 * service's own limit. The service's status, body and a few of its headers come back unchanged; no request header
 * but the content type goes upstream (no cookie, no credentials).
 */

const http = require('http');
const https = require('https');
const express = require('express');

const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const { requireUser } = require('../middleware/session');

const router = express.Router();

/** Response headers passed back from the service (as the editor's own proxy does); everything else is dropped. */
const PASSED_BACK = [ 'content-type', 'content-length', 'cache-control', 'x-content-type-options', 'retry-after', 'allow' ];

/**
 * An answer of the proxy itself: the API's error shape, plus the compile service's `error: { code, message }`, so the
 * editor's client (pd-editor packages/compiler-client) reads the same codes as from the service's own proxy.
 */
const proxyError = (res, status, code, message) => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.status(status).json({ success: false, status, message, error: { code, message } });
};

const forward = (req, res, path, body) => {
  const { url, timeoutSeconds } = config.pdlangCompiler;
  const target = new URL(url + path); // the URL is validated by lib/config.js
  const headers = { accept: 'application/json' };
  if (body !== null) {
    if (req.get('Content-Type')) {
      headers['content-type'] = req.get('Content-Type');
    }
    headers['content-length'] = String(body.length);
  }
  const transport = target.protocol === 'https:' ? https : http;
  let settled = false; // the proxy has answered with its own error
  const up = transport.request(target, { method: req.method, headers }, upRes => {
    const out = {};
    PASSED_BACK.forEach(name => {
      if (upRes.headers[name] !== undefined) {
        out[name] = upRes.headers[name];
      }
    });
    res.writeHead(upRes.statusCode || 502, out);
    upRes.pipe(res);
    upRes.on('error', () => res.destroy());
  });
  // The whole exchange, not only an idle socket: a compile sends nothing until it is finished.
  const timer = setTimeout(() => {
    settled = true;
    up.destroy();
    proxyError(res, 504, 'service-timeout', `The compile service did not answer within ${timeoutSeconds} s.`);
  }, timeoutSeconds * 1000);
  up.on('error', err => {
    clearTimeout(timer);
    if (settled) {
      return;
    }
    settled = true;
    process.stderr.write(`pdlang compiler: ${err.code || err.message}\n`);
    proxyError(res, 502, 'service-unavailable', 'The compile service cannot be reached. Please try again later.');
  });
  // The client went away, or the answer is complete: stop waiting.
  res.on('close', () => {
    clearTimeout(timer);
    if (!res.writableFinished) {
      up.destroy();
    }
  });
  up.end(body === null ? undefined : body);
};

/** 503 while no compile service is configured. */
const requireConfigured = (req, res, next) => {
  if (!config.pdlangCompiler.url) {
    return proxyError(res, 503, 'service-unavailable', 'The pdlang compiler is not configured on this server (PDLANG_COMPILER_URL).');
  }
  next();
};

/** The body as bytes, whatever its type, up to the service's limit. */
const rawBody = [
  express.raw({ type: () => true, limit: config.pdlangCompiler.maxBodyBytes }),
  (err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      return proxyError(res, 413, 'too-large', `The request body is larger than ${config.pdlangCompiler.maxBodyBytes} bytes.`);
    }
    if (err) {
      return proxyError(res, err.status && err.status < 500 ? err.status : 400, 'invalid-request', 'The request body could not be read.');
    }
    next();
  },
];

router.use(requireUser('Sign in to compile.'));

router.get('/health', requireConfigured, (req, res) => forward(req, res, '/health', null));
router.all('/health', (req, res) => {
  res.set('Allow', 'GET, HEAD');
  errorResponse({ public: true, status: 405, message: 'Use GET.' }, res);
});

router.post('/compile', requireConfigured, rawBody, (req, res) =>
  forward(req, res, '/compile', Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)));
router.all('/compile', (req, res) => {
  res.set('Allow', 'POST');
  errorResponse({ public: true, status: 405, message: 'Use POST.' }, res);
});

router.use((req, res) => errorResponse({ public: true, status: 404, message: 'The routes are GET /compile/health and POST /compile/compile.' }, res));

module.exports = router;
