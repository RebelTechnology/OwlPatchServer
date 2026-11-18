// Boots the real Express app in-process, on 127.0.0.1 and an ephemeral port,
// with an in-memory database and a fake WordPress bridge. Nothing here talks
// to the network beyond that loopback listener.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeDb } from './fake-mongo.js';

const require = createRequire(import.meta.url);

export const API_KEY = 'test-api-key';
export const JWT_SECRET = 'test-jwt-secret';
export const WORDPRESS_BASE_URL = 'http://wordpress.invalid';

const preload = (request, exports) => {
  const filename = require.resolve(request);
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
};

/**
 * Fake of lib/wordpress-bridge.js. Users are registered with `addUser`;
 * a cookie `wordpress_logged_in_x=<login>|...` is valid when `<login>` is a
 * registered user.
 */
export const createFakeWordpress = () => {
  const users = new Map(); // login -> { id, display_name, admin }
  const uploads = [];
  return {
    users,
    uploads,
    addUser(login, { id, admin = false, displayName = login }) {
      users.set(login, { id, admin, display_name: displayName });
      return `${login}|1999999999|token|hash`; // the cookie value
    },
    bridge: {
      validateAuthCookie: async cookie => users.has(cookie.split('|')[0]),
      getUserInfo: async login => (users.has(login) ? { ...users.get(login) } : false),
      getUserInfoBatch: async ids => {
        const result = {};
        for (const user of users.values()) {
          if (ids.includes(user.id)) {
            result[user.id] = { display_name: user.display_name };
          }
        }
        return result;
      },
      uploadSources: async (patchId, files) => {
        uploads.push({ patchId, files });
        return { files: files.map(file => ({ name: file.name })) };
      },
    },
  };
};

/**
 * Starts the API. Call `close()` when done.
 *
 * Environment variables are process-wide and read once when lib/config.js is
 * first required, so use one harness per test file.
 */
export const startApi = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owl-api-test-'));
  const dirs = { sysex: 'sysex', js: 'js', c: 'c' };
  Object.keys(dirs).forEach(key => {
    dirs[key] = path.join(dir, dirs[key]);
    fs.mkdirSync(dirs[key]);
  });

  Object.assign(process.env, {
    NODE_ENV: 'staging',
    API_PORT: '3999',
    MONGO_CONNECTION_STRING: 'mongodb://fake.invalid/owl',
    MONGO_COLLECTION: 'patches',
    JWT_SECRET,
    API_KEY,
    PATCH_UPLOAD_SECRET: 'upload-secret',
    WORDPRESS_BASE_URL,
    WORDPRESS_XML_RPC_USERNAME: 'xmlrpc',
    WORDPRESS_XML_RPC_PASSWORD: 'xmlrpc-password',
    PATCH_SOURCE_URL_FRAGMENT: 'wp-content/uploads/patch-files',
    PATCH_FILES_SOURCE_PATH: path.join(dir, 'patch-files'),
    PATCH_BUILDER_PATH: path.join(dir, 'patch-builder.php'),
    HEAVY_BUILD_SCRIPT_PATH: path.join(dir, 'heavy.sh'),
    BUILD_SOURCE_PATH: path.join(dir, 'build-src'),
    BUILD_TEMP_PATH: path.join(dir, 'build-tmp'),
    SYSEX_PATH: dirs.sysex,
    JS_PATH: dirs.js,
    C_PATH: dirs.c,
    JS_BUILD_TYPE: 'min',
  });

  const db = createFakeDb();
  const monk = Object.assign(() => db, { id: require('monk').id });
  preload('monk', monk);
  const wordpress = createFakeWordpress();
  preload('../../lib/wordpress-bridge.js', wordpress.bridge);

  const app = require('../../app');
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  /**
   * Sends a request. `body` is sent as JSON; `cookie` and `token` add the
   * WordPress cookie and the Bearer token. Returns { status, headers, body }
   * with the body parsed as JSON when it is JSON, else as text.
   */
  const request = async (method, url, { body, cookie, token, headers = {}, raw } = {}) => {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) {
      init.body = raw ? body : JSON.stringify(body);
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    }
    if (cookie) {
      init.headers.Cookie = `wordpress_logged_in_abc=${encodeURIComponent(cookie)}`;
    }
    if (token) {
      init.headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(base + url, init);
    const text = await response.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch (e) { /* not JSON */ }
    return { status: response.status, headers: response.headers, body: parsed };
  };

  return {
    app,
    db,
    wordpress,
    dirs,
    request,
    collection: db.get('patches'),
    async close() {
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
