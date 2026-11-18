// Boots the real Express app in-process, on 127.0.0.1 and an ephemeral port,
// with an in-memory database. Nothing here talks to the network beyond that
// loopback listener (and the mock OIDC provider, also on 127.0.0.1, in the tests that use it).
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFakeDb } from './fake-mongo.js';

const require = createRequire(import.meta.url);
const { createProvider } = require('../../../test/oidc/provider.js');

export const SESSION_SECRET = 'test-session-secret-0123456789';
export const PUBLIC_BASE_URL = 'http://site.invalid';
export const SESSION_COOKIE = 'opl_session';

const preload = (request, exports) => {
  const filename = require.resolve(request);
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
};

export const startApi = async ({ env = {}, oidc = false } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owl-api-test-'));
  const dirs = { sysex: 'sysex', js: 'js', c: 'c' };
  Object.keys(dirs).forEach(key => {
    dirs[key] = path.join(dir, dirs[key]);
    fs.mkdirSync(dirs[key]);
  });

  // A mock OIDC provider, for the two providers the API knows (WordPress and Google), on 127.0.0.1.
  let idp = null;
  if (oidc) {
    idp = createProvider({ clientId: 'opl-client', clientSecret: 'opl-client-secret', redirectUris: [ `${PUBLIC_BASE_URL}/api/login/callback` ] });
    await idp.start();
    Object.assign(env, {
      OIDC_WORDPRESS_ISSUER: idp.issuer,
      OIDC_WORDPRESS_CLIENT_ID: 'opl-client',
      OIDC_WORDPRESS_CLIENT_SECRET: 'opl-client-secret',
      OIDC_GOOGLE_ISSUER: idp.issuer,
      OIDC_GOOGLE_CLIENT_ID: 'opl-client',
      OIDC_GOOGLE_CLIENT_SECRET: 'opl-client-secret',
    });
  }

  Object.assign(process.env, {
    NODE_ENV: 'staging',
    API_PORT: '3999',
    MONGO_CONNECTION_STRING: 'mongodb://fake.invalid/owl',
    MONGO_COLLECTION: 'patches',
    PUBLIC_BASE_URL,
    SESSION_SECRET,
    UPLOAD_PATH: path.join(dir, 'uploads'),
    PATCH_BUILDER_PATH: path.join(dir, 'patch-builder.php'),
    HEAVY_BUILD_SCRIPT_PATH: path.join(dir, 'heavy.sh'),
    BUILD_SOURCE_PATH: path.join(dir, 'build-src'),
    BUILD_TEMP_PATH: path.join(dir, 'build-tmp'),
    SYSEX_PATH: dirs.sysex,
    JS_PATH: dirs.js,
    C_PATH: dirs.c,
    JS_BUILD_TYPE: 'min',
    ...env,
  });

  const db = createFakeDb();
  const monk = Object.assign(() => db, { id: require('monk').id });
  preload('monk', monk);
  const app = require('../../app');
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const users = db.get('users');
  const sessions = db.get('sessions');
  const sidHash = sid => crypto.createHmac('sha256', SESSION_SECRET).update(sid).digest('hex');

  /**
   * Adds a user (with `wpUserId` = `id`) and a session for them, directly in the database. Returns the session
   * id, to pass as `cookie` to `request`. Synchronous, so a test can set its users up in `beforeAll`.
   */
  const addUser = (login, { id, admin = false, displayName = login, idle = 0 } = {}) => {
    const _id = require('monk').id();
    users.docs.push({ _id, wpUserId: id, displayName, isAdmin: admin, identities: [], createdAt: new Date() });
    return addSession(String(_id), idle);
  };
  const addSession = (userId, idle = 0) => {
    const sid = crypto.randomBytes(24).toString('base64url');
    const lastSeen = new Date(Date.now() - idle * 1000);
    sessions.docs.push({ sidHash: sidHash(sid), userId, createdAt: lastSeen, lastSeen });
    return sid;
  };

  /**
   * Sends a request. `body` is sent as JSON (or as is with `raw`); `cookie` is a session id from `addUser`.
   * POST, PUT and DELETE carry X-Requested-With unless `csrf: false`. Returns { status, headers, body }
   * with the body parsed as JSON when it is JSON, else as text. `redirect: 'manual'` is the default.
   */
  const request = async (method, url, { body, cookie, headers = {}, raw, csrf = true, form } = {}) => {
    const init = { method, headers: { ...headers }, redirect: 'manual' };
    if (body !== undefined) {
      init.body = raw ? body : JSON.stringify(body);
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    }
    if (form) {
      init.body = form;
    }
    if (csrf && method !== 'GET' && method !== 'HEAD') {
      init.headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    if (cookie) {
      init.headers.Cookie = `${SESSION_COOKIE}=${cookie}`;
    }
    const response = await fetch(base + url, init);
    const text = await response.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch (e) { /* not JSON */ }
    return { status: response.status, headers: response.headers, body: parsed };
  };

  /**
   * Signs in through the mock provider as `identity` (its claims) and returns what the browser would
   * end up with: { status, location, sid, steps } where `sid` is the session cookie (or undefined) and
   * `location` the last redirect target. `returnTo` is passed to /login; `login` sends a
   * session cookie along (to see that a login replaces it).
   */
  const signIn = async (provider, identity, { returnTo, cookie, tamperState } = {}) => {
    idp.identity = identity;
    const jar = {};
    if (cookie) {
      jar[SESSION_COOKIE] = cookie;
    }
    const steps = [];
    const rewrite = location => location.replace(`${PUBLIC_BASE_URL}/api`, base);
    let url = `${base}/login?provider=${provider}` + (returnTo === undefined ? '' : `&returnTo=${encodeURIComponent(returnTo)}`);
    for (let hop = 0; hop < 6; hop++) {
      const response = await fetch(url, { redirect: 'manual', headers: { Cookie: Object.entries(jar).map(([ k, v ]) => `${k}=${v}`).join('; ') } });
      response.headers.getSetCookie().forEach(line => {
        const [ pair ] = line.split(';');
        const at = pair.indexOf('=');
        jar[pair.slice(0, at)] = pair.slice(at + 1);
        if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) {
          delete jar[pair.slice(0, at)];
        }
      });
      const location = response.headers.get('location');
      steps.push({ url, status: response.status, location, setCookie: response.headers.getSetCookie() });
      if (!location) {
        return { status: response.status, location: null, sid: jar[SESSION_COOKIE], jar, steps };
      }
      if (/\/login\/callback/.test(location) && tamperState) {
        url = rewrite(location).replace(/state=[^&]+/, 'state=tampered');
      } else {
        url = rewrite(location);
      }
      if (!url.startsWith(base) && !url.startsWith(idp.issuer)) {
        return { status: response.status, location, sid: jar[SESSION_COOKIE], jar, steps };
      }
    }
    throw new Error('too many redirects');
  };

  return {
    idp,
    signIn,
    app,
    db,
    addUser,
    addSession,
    users,
    sessions,
    dirs,
    base,
    uploadsDir: path.join(dir, 'uploads'),
    request,
    collection: db.get('patches'),
    async close() {
      if (idp) {
        await idp.stop();
      }
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
};

// A patch with every field the validators require, for seeding the database.
export const patchFixture = (overrides = {}) => ({
  name: 'Test Patch',
  seoName: 'Test_Patch',
  author: { name: 'Some Author' },
  description: 'A description',
  instructions: 'Some instructions',
  tags: ['delay', 'Reverb'],
  published: true,
  creationTimeUtc: 1500000000000,
  downloadCount: 0,
  starList: [],
  github: [],
  inputs: 2,
  outputs: 2,
  compilationType: 'cpp',
  parameters: [],
  ...overrides,
});
