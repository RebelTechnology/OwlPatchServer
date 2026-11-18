// Authentication: POST /session (API key to JWT), Bearer tokens, WordPress cookies.
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_KEY, JWT_SECRET, patchFixture, startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

let api;
const hash = (nonce, key = API_KEY) => crypto.createHash('sha256').update(nonce + key).digest('hex');
const post = (opts = {}) => api.request('POST', '/patches', { body: { patch: patchFixture({ name: 'x' + Math.random(), seoName: undefined, author: undefined }) }, ...opts });

beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.close());

describe('POST /session', () => {
  it('issues a token for the hash of nonce + API key', async () => {
    const { status, body } = await api.request('POST', '/session', { body: { nonce: 'n1', apiKeyHash: hash('n1') } });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, message: 'Authenticated.' });
    const payload = jwt.verify(body.token, JWT_SECRET);
    expect(payload).toMatchObject({ iss: 'Rebel Technology', sub: 'OWL API' });
    expect(payload.iat).toBeTypeOf('number');
  });

  it('accepts form-encoded bodies too', async () => {
    const { status } = await api.request('POST', '/session', {
      body: `nonce=n2&apiKeyHash=${hash('n2')}`,
      raw: true,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    expect(status).toBe(200);
  });

  it('rejects a wrong hash with 401', async () => {
    const { status, body } = await api.request('POST', '/session', { body: { nonce: 'n3', apiKeyHash: hash('n3', 'wrong key') } });
    expect(status).toBe(401);
    expect(body).toEqual({ success: false, status: 401, message: 'Unauthorized' });
  });

  it('rejects a missing or non-string nonce or hash with 400', async () => {
    const noNonce = await api.request('POST', '/session', { body: { apiKeyHash: hash('x') } });
    expect(noNonce.status).toBe(400);
    expect(noNonce.body.message).toBe('Missing or invalid nonce.');
    const noHash = await api.request('POST', '/session', { body: { nonce: 'x' } });
    expect(noHash.status).toBe(400);
    expect(noHash.body.message).toBe('Missing or invalid password hash.');
    const arrayNonce = await api.request('POST', '/session', { body: { nonce: ['x'], apiKeyHash: hash('x') } });
    expect(arrayNonce.status).toBe(400);
  });
});

describe('Bearer tokens', () => {
  const tokenFor = async () => {
    const { body } = await api.request('POST', '/session', { body: { nonce: 'n', apiKeyHash: hash('n') } });
    return body.token;
  };

  it('authenticate as the API user', async () => {
    const { status, body } = await post({ token: await tokenFor() });
    expect(status).toBe(200);
    expect(body.patch.author).toEqual({ name: 'API user' });
  });

  it('are rejected silently (as anonymous) when the signature is wrong', async () => {
    const forged = jwt.sign({ sub: 'OWL API' }, 'another secret');
    const { status, body } = await post({ token: forged });
    expect(status).toBe(401);
    expect(body.message).toBe('Access denied.');
  });

  it('expire after two weeks', async () => {
    const old = jwt.sign({ sub: 'OWL API', iat: Math.floor(Date.now() / 1000) - 15 * 24 * 3600 }, JWT_SECRET);
    const { status, body } = await post({ token: old });
    expect(status).toBe(401);
    expect(body.message).toBe('auth: Token expired!');
  });

  it('are accepted just inside two weeks', async () => {
    const recent = jwt.sign({ sub: 'OWL API', iat: Math.floor(Date.now() / 1000) - 13 * 24 * 3600 }, JWT_SECRET);
    const { status } = await post({ token: recent });
    expect(status).toBe(200);
  });

  it('are ignored when the header is not a Bearer header', async () => {
    const { status } = await post({ headers: { Authorization: 'Basic abc' } });
    expect(status).toBe(401);
  });
});

describe('WordPress cookie', () => {
  it('authenticates a user known to WordPress', async () => {
    const cookie = api.wordpress.addUser('carol', { id: 21 });
    const { status, body } = await post({ cookie });
    expect(status).toBe(200);
    expect(body.patch.author).toEqual({ wordpressId: 21 });
  });

  it('is not accepted when WordPress does not validate it', async () => {
    const { status } = await post({ cookie: 'nobody|1999999999|x|y' });
    expect(status).toBe(401);
  });

  it('is also accepted in the request body as credentials (used by the WordPress plugin)', async () => {
    const cookie = api.wordpress.addUser('dave', { id: 22 });
    const { status, body } = await api.request('POST', '/patches', {
      body: { credentials: { type: 'wp', cookie }, patch: { name: 'from the plugin', description: 'd', instructions: 'i' } },
    });
    expect(status).toBe(200);
    expect(body.patch.author).toEqual({ wordpressId: 22 });
  });

  it('is ignored when the credentials type is not wp', async () => {
    const cookie = api.wordpress.addUser('erin', { id: 23 });
    const { status } = await api.request('POST', '/patches', {
      body: { credentials: { type: 'tk', cookie }, patch: { name: 'nope' } },
    });
    expect(status).toBe(401);
  });
});
