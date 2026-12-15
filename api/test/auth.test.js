// OIDC login (authorisation code + PKCE, against the mock provider), users, sessions, /me, logout and the
// X-Requested-With guard.
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patchFixture, SESSION_COOKIE, startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);

let api;

beforeAll(async () => {
  api = await startApi({ oidc: true });
});
afterAll(() => api.close());

const wp = (id, extra = {}) => ({ sub: `wp-${id}`, name: `WP User ${id}`, wp_user_id: id, wp_admin: false, ...extra });
const google = (sub, extra = {}) => ({ sub, name: `G ${sub}`, email: `${sub}@example.com`, ...extra });
const me = cookie => api.request('GET', '/me', { cookie });
const userBy = wpUserId => api.users.docs.find(user => user.wpUserId === wpUserId);

describe('GET /login', () => {
  it('redirects to the provider with PKCE (S256), state and nonce, and sets the login cookie', async () => {
    const response = await fetch(`${api.base}/login?provider=wordpress`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location'));
    expect(location.origin).toBe(api.idp.issuer);
    expect(location.pathname).toBe('/authorize');
    const q = location.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe('opl-client');
    expect(q.get('redirect_uri')).toBe('http://site.invalid/api/login/callback');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('state')).toBeTruthy();
    expect(q.get('nonce')).toBeTruthy();
    expect(q.get('scope')).toContain('openid');
    const cookie = response.headers.getSetCookie().find(line => line.startsWith('opl_login='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Secure/);
  });

  it('refuses an unknown or missing provider with 400', async () => {
    for (const query of ['', '?provider=facebook', '?provider=__proto__', '?provider[]=wordpress']) {
      const { status, body } = await api.request('GET', `/login${query}`);
      expect(status).toBe(400);
      expect(body).toEqual({ success: false, status: 400, message: 'Unknown provider.' });
    }
  });
});

describe('the callback', () => {
  it('signs a WordPress user in: matches the existing user by wpUserId, takes name and admin from the claims', async () => {
    api.addUser('migrated', { id: 42, displayName: 'old name' }); // a user from the migration: no identities yet
    const before = api.users.docs.length;
    const result = await api.signIn('wordpress', wp(42, { name: 'Fourty Two', wp_admin: true }), { returnTo: '/patch/Foo' });
    expect(result.location).toBe('/patch/Foo');
    expect(result.sid).toBeTruthy();
    expect(api.users.docs).toHaveLength(before); // matched, not created
    expect(userBy(42)).toMatchObject({ displayName: 'Fourty Two', isAdmin: true, identities: [{ provider: 'wordpress', subject: 'wp-42' }] });
    expect((await me(result.sid)).body).toEqual({
      loggedIn: true, id: String(userBy(42)._id), wpUserId: 42, displayName: 'Fourty Two', isAdmin: true, isEditor: false,
    });
  });

  it('sets the session cookie HttpOnly, Secure and SameSite=Lax, and the session is stored on the server', async () => {
    const result = await api.signIn('wordpress', wp(43));
    const line = result.steps.flatMap(step => step.setCookie).find(l => l.startsWith(`${SESSION_COOKIE}=`));
    expect(line).toMatch(/HttpOnly/);
    expect(line).toMatch(/Secure/);
    expect(line).toMatch(/SameSite=Lax/);
    expect(line).toMatch(/Path=\//);
    expect(line).toMatch(/Max-Age=\d+/);
    // Opaque: the stored session does not contain the id the browser holds.
    expect(api.sessions.docs.some(doc => JSON.stringify(doc).includes(result.sid))).toBe(false);
    expect(result.sid.length).toBeGreaterThanOrEqual(40);
  });

  it('creates a user for a WordPress user it has not seen, keeping the WordPress id', async () => {
    await api.signIn('wordpress', wp(77, { name: 'Newcomer' }));
    expect(userBy(77)).toMatchObject({ displayName: 'Newcomer', isAdmin: false, identities: [{ provider: 'wordpress', subject: 'wp-77' }] });
    expect(userBy(77).createdAt).toBeInstanceOf(Date);
  });

  it('gives a new Google user a wpUserId above every id in use (users, patch authors and stars)', async () => {
    await api.collection.insert(patchFixture({ name: 'Big', seoName: 'Big', author: { wordpressId: 500 }, starList: [{ userId: 900, timeStamp: 1 }] }));
    const first = await api.signIn('google', google('g-1'));
    const user = api.users.docs.find(u => u.identities.some(i => i.subject === 'g-1'));
    expect(user.wpUserId).toBe(901);
    expect(user.identities).toEqual([{ provider: 'google', subject: 'g-1' }]);
    expect((await me(first.sid)).body).toMatchObject({ loggedIn: true, wpUserId: 901, displayName: 'G g-1', isAdmin: false });

    await api.signIn('google', google('g-2'));
    expect(api.users.docs.find(u => u.identities.some(i => i.subject === 'g-2')).wpUserId).toBe(902);
  });

  it('gives distinct ids to Google users who sign in at the same moment', async () => {
    const UserModel = require('../models/user');
    const model = new UserModel(api.db);
    await Promise.all([ 'c-1', 'c-2', 'c-3', 'c-4' ].map(sub => model.upsertFromLogin({ provider: 'google', subject: sub, displayName: sub, isAdmin: false })));
    const ids = [ 'c-1', 'c-2', 'c-3', 'c-4' ].map(sub => api.users.docs.find(u => u.identities.some(i => i.subject === sub)).wpUserId);
    expect(new Set(ids).size).toBe(4);
  });

  it('matches a returning Google user by subject, without a new user', async () => {
    await api.signIn('google', google('g-3', { name: 'Old' }));
    const count = api.users.docs.length;
    await api.signIn('google', google('g-3', { name: 'New name' }));
    expect(api.users.docs).toHaveLength(count);
    expect(api.users.docs.find(u => u.identities.some(i => i.subject === 'g-3')).displayName).toBe('New name');
  });

  it('never makes a Google user an administrator, whatever the claims say', async () => {
    await api.signIn('google', google('g-4', { wp_admin: true, roles: ['administrator'] }));
    expect(api.users.docs.find(u => u.identities.some(i => i.subject === 'g-4')).isAdmin).toBe(false);
  });

  it('takes the admin flag from the claims on every login', async () => {
    await api.signIn('wordpress', wp(60, { wp_admin: true }));
    expect(userBy(60).isAdmin).toBe(true);
    await api.signIn('wordpress', wp(60, { wp_admin: false }));
    expect(userBy(60).isAdmin).toBe(false);
    await api.signIn('wordpress', wp(60, { wp_admin: false, roles: ['editor', 'administrator'] }));
    expect(userBy(60).isAdmin).toBe(true);
  });

  it('refuses a WordPress login whose wpUserId belongs to a user created through another provider', async () => {
    await api.signIn('google', google('g-5'));
    const taken = api.users.docs.find(u => u.identities.some(i => i.subject === 'g-5')).wpUserId;
    const result = await api.signIn('wordpress', wp(taken));
    expect(result.location).toBe('/login?error=failed');
    expect(result.sid).toBeUndefined();
  });

  it('refuses a WordPress login without a valid wp_user_id claim', async () => {
    const result = await api.signIn('wordpress', { sub: 'x', name: 'No id' });
    expect(result.location).toBe('/login?error=failed');
    expect(result.sid).toBeUndefined();
  });

  it('uses PKCE: the provider saw a matching code_verifier', async () => {
    api.idp.log.length = 0;
    await api.signIn('wordpress', wp(61));
    expect(api.idp.log.find(entry => entry.type === 'token')).toMatchObject({ pkce: true, sub: 'wp-61' });
  });

  it('sends the browser to /login?error=denied when the provider refuses', async () => {
    const result = await api.signIn('wordpress', { deny: true });
    expect(result.location).toBe('/login?error=denied');
    expect(result.sid).toBeUndefined();
  });

  it('refuses a state that was not issued to this browser, and one that is replayed', async () => {
    const tampered = await api.signIn('wordpress', wp(62), { tamperState: true });
    expect(tampered.location).toBe('/login?error=invalid_state');
    expect(tampered.sid).toBeUndefined();

    const done = await api.signIn('wordpress', wp(62));
    const callback = done.steps.find(step => /login\/callback/.test(step.url));
    const replay = await fetch(callback.url, { redirect: 'manual', headers: { Cookie: `opl_login=${new URL(callback.url).searchParams.get('state')}` } });
    expect(replay.status).toBe(302);
    expect(replay.headers.get('location')).toMatch(/^\/login\?error=/);
    expect(replay.headers.getSetCookie().some(line => line.startsWith(`${SESSION_COOKIE}=`) && !/Max-Age=0|Expires=Thu, 01 Jan 1970/.test(line))).toBe(false);
  });

  it('refuses a callback without the login cookie', async () => {
    const response = await fetch(`${api.base}/login/callback?state=abc&code=xyz`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/login?error=invalid_state');
  });

  it('replaces a session that came with the login', async () => {
    const old = api.addUser('old', { id: 63 });
    const result = await api.signIn('wordpress', wp(64), { cookie: old });
    expect(result.sid).not.toBe(old);
    expect((await me(old)).body).toEqual({ loggedIn: false });
    expect((await me(result.sid)).body.wpUserId).toBe(64);
  });

  it('only returns to a path on this site', async () => {
    const wanted = {
      '/patch/Foo?x=1#y': '/patch/Foo?x=1#y',
      '/': '/',
      '//evil.example/x': '/',
      '/\\evil.example': '/',
      'https://evil.example/': '/',
      'javascript:alert(1)': '/',
      'patch/Foo': '/',
      '/a\nb': '/',
      '': '/',
    };
    for (const [ given, expected ] of Object.entries(wanted)) {
      const result = await api.signIn('wordpress', wp(65), { returnTo: given });
      expect(result.location, JSON.stringify(given)).toBe(expected);
    }
  });
});

describe('GET /me', () => {
  it('says loggedIn: false without a session, with an unknown session id, and after a long idle time', async () => {
    expect((await me()).body).toEqual({ loggedIn: false });
    expect((await me('not-a-session')).body).toEqual({ loggedIn: false });
    const stale = api.addUser('stale', { id: 70, idle: 8 * 24 * 3600 });
    expect((await me(stale)).body).toEqual({ loggedIn: false });
  });

  it('is not cached', async () => {
    expect((await me()).headers.get('cache-control')).toBe('no-store');
  });

  it('keeps a session that is used: the idle clock restarts', async () => {
    const sid = api.addUser('busy', { id: 71, idle: 6 * 24 * 3600 });
    expect((await me(sid)).body.loggedIn).toBe(true);
    const session = api.sessions.docs.find(doc => doc.userId === String(userBy(71)._id));
    expect(Date.now() - new Date(session.lastSeen).getTime()).toBeLessThan(5000);
  });

  it('reads the name and admin flag from the user, not from the login', async () => {
    const sid = api.addUser('changing', { id: 72, displayName: 'Before' });
    userBy(72).displayName = 'After';
    userBy(72).isAdmin = true;
    expect((await me(sid)).body).toMatchObject({ displayName: 'After', isAdmin: true });
  });
});

describe('POST /logout', () => {
  it('ends the session: 204, the cookie is cleared and the session no longer works', async () => {
    const sid = api.addUser('leaving', { id: 80 });
    const { status, body, headers } = await api.request('POST', '/logout', { cookie: sid });
    expect(status).toBe(204);
    expect(body).toBe('');
    expect(headers.getSetCookie().find(line => line.startsWith(`${SESSION_COOKIE}=;`))).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await me(sid)).body).toEqual({ loggedIn: false });
    expect(api.sessions.docs.some(doc => doc.userId === String(userBy(80)._id))).toBe(false);
  });

  it('answers 204 without a session too', async () => {
    expect((await api.request('POST', '/logout')).status).toBe(204);
  });
});

describe('the X-Requested-With guard', () => {
  it('rejects POST, PUT and DELETE without the header, with 403, even before authentication', async () => {
    const sid = api.addUser('careful', { id: 90 });
    for (const [ method, url ] of [ [ 'POST', '/patches' ], [ 'PUT', '/patch/ffffffffffffffffffffffff' ], [ 'DELETE', '/patch/ffffffffffffffffffffffff' ], [ 'POST', '/logout' ], [ 'POST', '/uploads' ] ]) {
      for (const cookie of [ undefined, sid ]) {
        const { status, body } = await api.request(method, url, { cookie, csrf: false, body: { patch: { name: 'x' } } });
        expect(status, `${method} ${url}`).toBe(403);
        expect(body).toEqual({ success: false, status: 403, message: 'Missing X-Requested-With header.' });
      }
    }
    expect(api.collection.docs.filter(doc => doc.name === 'x')).toHaveLength(0);
    expect((await me(sid)).body.loggedIn).toBe(true); // the rejected logout did nothing
  });

  it('never asks for it on GET and HEAD', async () => {
    expect((await api.request('GET', '/patches', { csrf: false })).status).toBe(200);
    expect((await api.request('HEAD', '/patches', { csrf: false })).status).toBe(200);
  });

  it('accepts any non-empty value', async () => {
    const sid = api.addUser('careful2', { id: 91 });
    const { status } = await api.request('POST', '/patches', { cookie: sid, csrf: false, headers: { 'X-Requested-With': 'owl' }, body: { patch: { name: 'guarded' } } });
    expect(status).toBe(200);
  });

  it('does not stop the CORS preflight', async () => {
    const response = await fetch(`${api.base}/patches`, { method: 'OPTIONS', headers: { Origin: 'http://other.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-requested-with,content-type' } });
    expect(response.status).toBe(204);
  });
});

describe('what was removed', () => {
  it('has no /session route, and ignores the old credentials, cookie and Bearer token', async () => {
    expect((await api.request('POST', '/session', { body: { nonce: 'n', apiKeyHash: 'h' } })).status).toBe(404);
    const body = { patch: { name: 'old-style' }, credentials: { type: 'wp', cookie: 'x|1|2|3' } };
    for (const headers of [ {}, { Cookie: 'wordpress_logged_in_abc=carol%7C1999999999%7Ct%7Ch' }, { Authorization: 'Bearer abc' } ]) {
      const { status } = await api.request('POST', '/patches', { body, headers });
      expect(status).toBe(401);
    }
    expect((await api.request('POST', '/patch/ffffffffffffffffffffffff/sources', { body: { files: [] } })).status).toBe(404);
  });
});
