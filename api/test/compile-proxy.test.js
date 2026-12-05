// The signed-in proxy to the pdlang compile service (routes/compile.js), against a stub compile service on
// 127.0.0.1. Offline; ci/full.d/75-compile-proxy.sh runs it end to end with a real sign-in.
import { createRequire } from 'node:module';
import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi, SESSION_COOKIE } from './helpers/harness.js';

const require = createRequire(import.meta.url);

const MAX_BODY = 4096;

// A stand-in for the compile service: records each request (headers and raw body) and answers `stub.reply(request)`.
const startStub = async () => {
  const stub = {
    requests: [],
    reply: () => ({ status: 200, body: { ok: true, wasm: 'AGFzbQEAAAA=', diagnostics: [] } }),
  };
  stub.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      const request = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      stub.requests.push(request);
      const { status, body, headers = {}, delayMs = 0 } = await stub.reply(request);
      setTimeout(() => {
        if (res.destroyed) {
          return;
        }
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      }, delayMs);
    });
  });
  await new Promise(resolve => stub.server.listen(0, '127.0.0.1', resolve));
  stub.url = `http://127.0.0.1:${stub.server.address().port}`;
  stub.close = () => new Promise(resolve => {
    stub.server.closeAllConnections();
    stub.server.close(resolve);
  });
  return stub;
};

// A port nothing listens on.
const deadPort = async () => {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
};

let stub;
let api;
let alice;
let config;
let upstreamUrl;

const compileBody = { main: 'main.pd', files: [ { path: 'main.pd', text: '#N canvas 0 50 450 300 12;\n' } ], mode: 'pdlang' };

beforeAll(async () => {
  stub = await startStub();
  api = await startApi({ env: { PDLANG_COMPILER_URL: stub.url + '/', PDLANG_COMPILER_MAX_BODY: String(MAX_BODY), PDLANG_COMPILER_TIMEOUT: '45' } });
  alice = api.addUser('alice', { id: 7 });
  config = require('../lib/config');
  upstreamUrl = config.pdlangCompiler.url;
});
afterAll(async () => {
  await api.close();
  await stub.close();
});
beforeEach(() => {
  stub.requests.length = 0;
  stub.reply = () => ({ status: 200, body: { ok: true, wasm: 'AGFzbQEAAAA=', diagnostics: [] } });
  config.pdlangCompiler.url = upstreamUrl;
  config.pdlangCompiler.timeoutSeconds = 45;
});

describe('configuration', () => {
  it('reads PDLANG_COMPILER_URL without its trailing slash, the body limit and the time-out', () => {
    expect(upstreamUrl).toBe(stub.url);
    expect(config.pdlangCompiler.maxBodyBytes).toBe(MAX_BODY);
    expect(config.pdlangCompiler.timeoutSeconds).toBe(45);
  });
});

describe('signed in', () => {
  it('forwards POST /compile/compile with its body and content type, and passes the answer back', async () => {
    stub.reply = () => ({ status: 200, body: { ok: false, wasm: null, diagnostics: [ { severity: 'error', message: 'x' } ] }, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Internal': 'secret' } });
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: false, wasm: null, diagnostics: [ { severity: 'error', message: 'x' } ] });
    expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-internal')).toBeNull();
    expect(stub.requests).toHaveLength(1);
    const [ up ] = stub.requests;
    expect(up.method).toBe('POST');
    expect(up.url).toBe('/compile');
    expect(up.headers['content-type']).toBe('application/json');
    expect(JSON.parse(up.body.toString('utf8'))).toEqual(compileBody);
  });

  it('sends the bytes unchanged, not re-encoded JSON', async () => {
    const text = '{"main":"main.pd",  "files":[],"mode":"pdlang"}';
    await api.request('POST', '/compile/compile', { cookie: alice, body: text, raw: true });
    expect(stub.requests[0].body.toString('utf8')).toBe(text);
  });

  it('forwards no cookie, credentials or other request header upstream', async () => {
    await api.request('POST', '/compile/compile', {
      cookie: alice,
      body: compileBody,
      headers: { Authorization: 'Bearer abc', 'X-Forwarded-For': '10.0.0.1', Origin: 'http://site.invalid' },
    });
    const { headers } = stub.requests[0];
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers['x-requested-with']).toBeUndefined();
    expect(headers['x-forwarded-for']).toBeUndefined();
    expect(headers.origin).toBeUndefined();
    expect(Object.keys(headers).sort()).toEqual([ 'accept', 'connection', 'content-length', 'content-type', 'host' ]);
    expect(headers.host).toBe(new URL(stub.url).host);
  });

  it('sets no cookie of the compile service', async () => {
    stub.reply = () => ({ status: 200, body: { ok: true }, headers: { 'Set-Cookie': 'upstream=1' } });
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
    expect(r.status).toBe(200);
    expect(r.headers.getSetCookie().some(line => line.startsWith('upstream='))).toBe(false);
  });

  it('passes the service\'s error statuses and bodies through (400, 415, 503 with Retry-After, its 504)', async () => {
    const cases = [
      { status: 400, body: { error: { code: 'invalid-request', message: 'files is missing' } } },
      { status: 415, body: { error: { code: 'unsupported-media-type', message: 'json only' } } },
      { status: 503, body: { error: { code: 'busy', message: 'busy' } }, headers: { 'Retry-After': '5' } },
      { status: 504, body: { error: { code: 'compile-timeout', message: '30000 ms' } } },
    ];
    for (const answer of cases) {
      stub.reply = () => answer;
      const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
      expect(r.status).toBe(answer.status);
      expect(r.body).toEqual(answer.body);
      if (answer.headers) {
        expect(r.headers.get('retry-after')).toBe('5');
      }
    }
  });

  it('forwards GET /compile/health', async () => {
    stub.reply = () => ({ status: 200, body: { ok: true, service: 'pd-editor-compile-service', pdlang: { version: 'pdlang version 0.0.1' } } });
    const r = await api.request('GET', '/compile/health', { cookie: alice });
    expect(r.status).toBe(200);
    expect(r.body.service).toBe('pd-editor-compile-service');
    expect(stub.requests[0].method).toBe('GET');
    expect(stub.requests[0].url).toBe('/health');
    expect(stub.requests[0].headers.cookie).toBeUndefined();
  });

  it('answers 413 for a body over the limit and forwards nothing', async () => {
    const big = JSON.stringify({ ...compileBody, pad: 'x'.repeat(MAX_BODY) });
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: big, raw: true });
    expect(r.status).toBe(413);
    expect(r.body).toMatchObject({ success: false, status: 413, error: { code: 'too-large' } });
    expect(stub.requests).toHaveLength(0);
  });

  it('takes a body of exactly the limit', async () => {
    const base = JSON.stringify(compileBody);
    const body = base.slice(0, -1) + ',"pad":"' + 'x'.repeat(MAX_BODY - base.length - 9) + '"}';
    expect(Buffer.byteLength(body)).toBe(MAX_BODY);
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body, raw: true });
    expect(r.status).toBe(200);
    expect(stub.requests[0].body.length).toBe(MAX_BODY);
  });

  it('answers 502 when the service cannot be reached', async () => {
    config.pdlangCompiler.url = `http://127.0.0.1:${await deadPort()}`;
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ success: false, status: 502, error: { code: 'service-unavailable' } });
    const h = await api.request('GET', '/compile/health', { cookie: alice });
    expect(h.status).toBe(502);
  });

  it('answers 503 when no compile service is configured', async () => {
    config.pdlangCompiler.url = '';
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ success: false, status: 503, error: { code: 'service-unavailable' } });
    expect(r.body.message).toMatch(/PDLANG_COMPILER_URL/);
    const h = await api.request('GET', '/compile/health', { cookie: alice });
    expect(h.status).toBe(503);
    expect(stub.requests).toHaveLength(0);
  });

  it('answers 504 when the service does not answer within the time-out', async () => {
    config.pdlangCompiler.timeoutSeconds = 1;
    stub.reply = () => ({ status: 200, body: { ok: true }, delayMs: 3000 });
    const started = Date.now();
    const r = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody });
    expect(r.status).toBe(504);
    expect(r.body).toMatchObject({ success: false, status: 504, error: { code: 'service-timeout' } });
    expect(Date.now() - started).toBeLessThan(2900);
  });

  it('answers 405 for another method and 404 for another path', async () => {
    const put = await api.request('PUT', '/compile/compile', { cookie: alice, body: compileBody });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('POST');
    const post = await api.request('POST', '/compile/health', { cookie: alice, body: {} });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
    const other = await api.request('GET', '/compile/other', { cookie: alice });
    expect(other.status).toBe(404);
    expect(stub.requests).toHaveLength(0);
  });
});

describe('signed out', () => {
  it('answers 401 in the API\'s error shape and forwards nothing', async () => {
    const r = await api.request('POST', '/compile/compile', { body: compileBody });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ success: false, status: 401, message: 'Sign in to compile.' });
    const h = await api.request('GET', '/compile/health');
    expect(h.status).toBe(401);
    expect(stub.requests).toHaveLength(0);
  });

  it('answers 401 for an unknown session cookie', async () => {
    const r = await api.request('POST', '/compile/compile', { cookie: 'not-a-session', body: compileBody });
    expect(r.status).toBe(401);
    expect(stub.requests).toHaveLength(0);
  });

  it('answers 401 before reading a large body', async () => {
    const big = 'x'.repeat(MAX_BODY * 4);
    const r = await api.request('POST', '/compile/compile', { body: big, raw: true });
    expect(r.status).toBe(401);
  });

  it('answers 401 even when no compile service is configured', async () => {
    config.pdlangCompiler.url = '';
    const r = await api.request('GET', '/compile/health');
    expect(r.status).toBe(401);
  });
});

describe('CSRF guard', () => {
  it('answers 403 to a POST without X-Requested-With, signed in or not', async () => {
    const signedIn = await api.request('POST', '/compile/compile', { cookie: alice, body: compileBody, csrf: false });
    expect(signedIn.status).toBe(403);
    expect(signedIn.body).toEqual({ success: false, status: 403, message: 'Missing X-Requested-With header.' });
    const anonymous = await api.request('POST', '/compile/compile', { body: compileBody, csrf: false });
    expect(anonymous.status).toBe(403);
    expect(stub.requests).toHaveLength(0);
  });

  it('needs no X-Requested-With for GET /compile/health', async () => {
    const r = await api.request('GET', '/compile/health', { cookie: alice });
    expect(r.status).toBe(200);
  });
});

describe('the rest of the API', () => {
  it('still parses JSON bodies elsewhere and loads the session there', async () => {
    const me = await api.request('GET', '/me', { cookie: alice });
    expect(me.status).toBe(200);
    expect(me.body.loggedIn).toBe(true);
    expect(SESSION_COOKIE).toBe('opl_session');
  });
});
