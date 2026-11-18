'use strict';

// Drives the whole sign-in flow against a running API and the mock provider, like a browser would (cookie jar,
// manual redirects): login -> provider -> callback -> /me -> create, upload, edit, star, delete -> logout.
// Started by ci/full.d/60-oidc-flow.sh, which sets the environment:
//
//   SITE_URL      the origin the API is served under (/api/... is proxied to it, as nginx will)
//   IDP_URL       the mock provider's origin (its /__identity sets who signs in next)
//   UPLOAD_PATH   the API's upload directory (to see that files arrive and go)
//   MONGO_URL     the database (to check the indexes the API creates)
//   API_DIR       api/ (for the monk driver)

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const site = process.env.SITE_URL;
const idp = process.env.IDP_URL;

const jar = {};
const remember = response => {
  response.headers.getSetCookie().forEach(line => {
    const [ pair ] = line.split(';');
    const at = pair.indexOf('=');
    const name = pair.slice(0, at);
    if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) {
      delete jar[name];
    } else {
      jar[name] = pair.slice(at + 1);
    }
  });
};
const cookieHeader = () => Object.entries(jar).map(([ k, v ]) => `${k}=${v}`).join('; ');

const call = async (method, url, { body, form, headers = {}, csrf = true } = {}) => {
  const init = { method, redirect: 'manual', headers: { Cookie: cookieHeader(), ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  if (form) {
    init.body = form;
  }
  if (csrf && method !== 'GET') {
    init.headers['X-Requested-With'] = 'XMLHttpRequest';
  }
  const response = await fetch(url.startsWith('http') ? url : site + url, init);
  remember(response);
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch (e) { /* text */ }
  return { status: response.status, headers: response.headers, body: parsed };
};

/** Signs in as `identity` with `provider`; returns the path the browser ends up on. */
const signIn = async (provider, identity, returnTo) => {
  await fetch(`${idp}/__identity`, { method: 'POST', body: JSON.stringify(identity) });
  let url = `${site}/api/login?provider=${provider}` + (returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : '');
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: { Cookie: cookieHeader() } });
    remember(response);
    const location = response.headers.get('location');
    assert.ok(location, `no redirect from ${url} (status ${response.status})`);
    if (location.startsWith('/')) {
      return location;
    }
    url = location;
  }
  throw new Error('too many redirects');
};

const step = name => process.stdout.write(`== ${name}\n`);

const main = async () => {
  step('anonymous');
  assert.deepStrictEqual((await call('GET', '/api/me')).body, { loggedIn: false });
  const noHeader = await call('POST', '/api/logout', { csrf: false });
  assert.strictEqual(noHeader.status, 403, 'POST without X-Requested-With must be refused');
  assert.strictEqual((await call('POST', '/api/patches', { body: { patch: { name: 'x' } } })).status, 401);
  assert.strictEqual((await call('GET', '/api/login?provider=nope')).status, 400);

  step('WordPress login (administrator) and returnTo');
  const landed = await signIn('wordpress', { sub: 'wp-42', name: 'Ada Lovelace', wp_user_id: 42, wp_admin: true }, '/patch/Foo');
  assert.strictEqual(landed, '/patch/Foo');
  assert.ok(jar.opl_session, 'a session cookie was set');
  const me = (await call('GET', '/api/me')).body;
  assert.strictEqual(me.loggedIn, true);
  assert.strictEqual(me.wpUserId, 42);
  assert.strictEqual(me.displayName, 'Ada Lovelace');
  assert.strictEqual(me.isAdmin, true);
  assert.ok(/^[0-9a-f]{24}$/.test(me.id));

  step('create, upload, edit');
  const created = await call('POST', '/api/patches', { body: { patch: { name: 'Flow Patch', description: 'd', instructions: 'i' } } });
  assert.strictEqual(created.status, 200, JSON.stringify(created.body));
  assert.deepStrictEqual(created.body.patch.author, { wordpressId: 42 });
  assert.strictEqual(created.body.url, `${site}/patch/Flow_Patch`);
  const id = created.body._id;

  const data = new FormData();
  data.append('files', new Blob([ '// first file\n' ]), 'Gain.hpp');
  data.append('files', new Blob([ 'x' ]), 'bad.exe');
  const uploaded = await call('POST', `/api/patch/${id}/files`, { form: data });
  assert.strictEqual(uploaded.status, 200);
  assert.deepStrictEqual(uploaded.body.files.map(f => [ f.name, f.err ]), [ [ 'Gain.hpp', false ], [ 'bad.exe', true ] ]);
  assert.strictEqual(uploaded.body.files[0].path, `/api/patch/${id}/files/Gain.hpp`);

  const file = await call('GET', uploaded.body.files[0].path);
  assert.strictEqual(file.status, 200);
  assert.strictEqual(file.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.strictEqual(file.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(file.body, '// first file\n');

  const edited = await call('PUT', `/api/patch/${id}`, { body: { patch: { _id: id, name: 'Flow Patch', author: { wordpressId: 42 }, description: 'new', instructions: 'i', github: [ uploaded.body.files[0].path ] } } });
  assert.strictEqual(edited.status, 200, JSON.stringify(edited.body));
  assert.deepStrictEqual(edited.body.patch.github, [ `/api/patch/${id}/files/Gain.hpp` ]);
  assert.strictEqual(edited.body.patch.author.name, 'Ada Lovelace', 'the author name comes from users');

  step('files uploaded before the patch exists');
  const pre = new FormData();
  pre.append('files', new Blob([ '// pre\n' ]), 'Pre.cpp');
  const tmp = await call('POST', '/api/uploads', { form: pre });
  assert.strictEqual(tmp.status, 200);
  assert.ok(tmp.body.fileUploadToken);
  const second = await call('POST', '/api/patches', { body: { patch: { name: 'Second', github: [ tmp.body.files[0].path ] }, fileUploadToken: tmp.body.fileUploadToken } });
  assert.strictEqual(second.status, 200, JSON.stringify(second.body));
  assert.deepStrictEqual(second.body.patch.github, [ `/api/patch/${second.body._id}/files/Pre.cpp` ]);
  assert.strictEqual((await call('GET', second.body.patch.github[0])).body, '// pre\n');
  assert.strictEqual((await call('GET', tmp.body.files[0].path)).status, 404, 'the temporary copy is gone');

  step('stars, lists and authors');
  assert.strictEqual((await call('POST', `/api/patch/${id}/star`)).body.result.userId, 42);
  assert.strictEqual((await call('GET', `/api/patch/${id}`)).body.result.starList.length, 1);
  assert.strictEqual((await call('DELETE', `/api/patch/${id}/star`)).status, 200);
  assert.strictEqual((await call('POST', '/api/patch/ffffffffffffffffffffffff/star')).status, 404);
  assert.strictEqual((await call('POST', '/api/patch/abc/star')).status, 400);
  const list = (await call('GET', '/api/patches')).body;
  assert.ok(list.result.some(p => p.name === 'Flow Patch'));
  const authors = (await call('GET', '/api/authors?onlyForPublicPatches=0')).body.result;
  assert.ok(authors.some(a => a.wordpressId === 42 && a.name === 'Ada Lovelace'), JSON.stringify(authors));

  step('Google login: a new user gets a new wpUserId, never an administrator');
  const back = await signIn('google', { sub: 'g-1', name: 'Grace', email: 'grace@example.com', wp_admin: true });
  assert.strictEqual(back, '/');
  const grace = (await call('GET', '/api/me')).body;
  assert.strictEqual(grace.loggedIn, true);
  assert.ok(grace.wpUserId > 42, `wpUserId ${grace.wpUserId} must be above 42`);
  assert.strictEqual(grace.isAdmin, false);
  assert.strictEqual((await call('DELETE', `/api/patch/${id}`)).status, 401, 'not her patch');
  const again = await signIn('google', { sub: 'g-1', name: 'Grace H.' });
  assert.strictEqual(again, '/');
  const grace2 = (await call('GET', '/api/me')).body;
  assert.strictEqual(grace2.wpUserId, grace.wpUserId);
  assert.strictEqual(grace2.displayName, 'Grace H.');

  step('back as Ada: delete removes the files; logout');
  await signIn('wordpress', { sub: 'wp-42', name: 'Ada Lovelace', wp_user_id: 42, wp_admin: true });
  assert.ok(fs.existsSync(path.join(process.env.UPLOAD_PATH, id, 'Gain.hpp')));
  assert.strictEqual((await call('DELETE', `/api/patch/${id}`)).status, 200);
  assert.ok(!fs.existsSync(path.join(process.env.UPLOAD_PATH, id)), 'the files went with the patch');
  const old = jar.opl_session;
  assert.strictEqual((await call('POST', '/api/logout')).status, 204);
  assert.deepStrictEqual((await call('GET', '/api/me')).body, { loggedIn: false });
  jar.opl_session = old; // the cookie of the ended session must not work any more
  assert.deepStrictEqual((await call('GET', '/api/me')).body, { loggedIn: false });

  step('what the API created in MongoDB');
  const { MongoClient } = require(require.resolve('mongodb', { paths: [ process.env.API_DIR ] }));
  const db = await MongoClient.connect(process.env.MONGO_URL);
  const keys = name => db.collection(name).indexes();
  const users = await keys('users');
  assert.ok(users.some(i => i.key.wpUserId === 1 && i.unique), 'unique index on users.wpUserId');
  const sessions = await keys('sessions');
  assert.ok(sessions.some(i => i.key.lastSeen === 1 && i.expireAfterSeconds > 0), 'TTL index on sessions.lastSeen');
  assert.ok(sessions.some(i => i.key.sidHash === 1 && i.unique), 'unique index on sessions.sidHash');
  const stored = await db.collection('sessions').find({}).toArray();
  assert.ok(!JSON.stringify(stored).includes(old), 'the session id is not stored in the clear');
  await db.close();

  process.stdout.write('OK\n');
};

main().catch(error => {
  process.stderr.write(`FAILED: ${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
