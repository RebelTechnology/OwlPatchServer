// @vitest-environment node
// The dev and preview servers proxy /api to the live API, read only. A stand-in "live API" on a local
// port records what reaches it; the real Vite dev server (with this app's vite.config.js) sits in front.
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'vite';

let upstream;
let upstreamRequests;
let dev;
let base;

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

const call = (method, path, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end(method === 'GET' || method === 'HEAD' ? undefined : '{}');
  });

beforeAll(async () => {
  upstreamRequests = [];
  upstream = http.createServer((req, res) => {
    upstreamRequests.push({ method: req.method, url: req.url, headers: req.headers });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  const upstreamPort = await listen(upstream);

  process.env.OWL_API_TARGET = `http://127.0.0.1:${upstreamPort}`;
  dev = await createServer({
    configFile: new URL('../vite.config.js', import.meta.url).pathname,
    logLevel: 'silent',
    server: { port: 0, host: '127.0.0.1' },
  });
  await dev.listen();
  base = `http://127.0.0.1:${dev.httpServer.address().port}`;
});

afterAll(async () => {
  delete process.env.OWL_API_TARGET;
  await dev.close();
  await new Promise((resolve) => upstream.close(resolve));
});

describe('dev proxy to the live API', () => {
  it('forwards GET', async () => {
    const res = await call('GET', '/api/patches/');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
    expect(upstreamRequests.map((r) => `${r.method} ${r.url}`)).toContain('GET /api/patches/');
  });

  it('forwards HEAD', async () => {
    const res = await call('HEAD', '/api/tags');
    expect(res.status).toBe(200);
    expect(upstreamRequests.map((r) => `${r.method} ${r.url}`)).toContain('HEAD /api/tags');
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses %s with 405 and never forwards it', async (method) => {
    const before = upstreamRequests.length;
    for (const path of ['/api/patches', '/api/patches/abc', '/api']) {
      const res = await call(method, path);
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('GET, HEAD');
    }
    expect(upstreamRequests.length).toBe(before);
  });

  it('does not forward OPTIONS (Vite answers the CORS preflight itself)', async () => {
    const before = upstreamRequests.length;
    await call('OPTIONS', '/api/patches', { Origin: 'http://example.org', 'Access-Control-Request-Method': 'DELETE' });
    expect(upstreamRequests.length).toBe(before);
  });

  it('does not send cookies or authorization to the live site', async () => {
    await call('GET', '/api/patches/?cookies', { Cookie: 'wordpress_logged_in=secret', Authorization: 'Bearer secret' });
    const forwarded = upstreamRequests.find((r) => r.url === '/api/patches/?cookies');
    expect(forwarded).toBeTruthy();
    expect(forwarded.headers.cookie).toBeUndefined();
    expect(forwarded.headers.authorization).toBeUndefined();
  });

  it('answers GET /api/me locally as not logged in, without forwarding', async () => {
    const before = upstreamRequests.length;
    const res = await call('GET', '/api/me');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ loggedIn: false });
    expect(upstreamRequests.length).toBe(before);
  });

  it('answers POST /api/logout locally with 204, without forwarding', async () => {
    const before = upstreamRequests.length;
    const res = await call('POST', '/api/logout');
    expect(res.status).toBe(204);
    expect(upstreamRequests.length).toBe(before);
  });
});
