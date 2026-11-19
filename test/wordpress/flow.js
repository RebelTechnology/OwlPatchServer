'use strict';

// Signs two real WordPress users in to the API through a real WordPress running Automattic's OpenID Connect
// Server plugin and the cutover claims plugin, the way a browser would: wp-login.php form, then the API's
// /api/login, the provider's authorize endpoint, its consent form, and back to /api/login/callback (cookie jars
// per origin, redirects followed by hand, forms read from the HTML). It also does one code exchange of its own to
// record the claims WordPress issues. Started by ci/full.d/61-wordpress-oidc.sh, which sets:
//
//   SITE_URL   the origin /api is served under (as nginx will)
//   WP_ENV     the file test/wordpress/setup.sh wrote (WordPress URL, client secret, the two users)
//   CLAIMS_OUT where to write the claims seen, as JSON (no secrets)

const assert = require('assert');
const fs = require('fs');

const site = process.env.SITE_URL;
const env = {};
fs.readFileSync(process.env.WP_ENV, 'utf8').split('\n').forEach(line => {
  const at = line.indexOf('=');
  if (at > 0) {
    env[line.slice(0, at)] = line.slice(at + 1);
  }
});
const wp = env.WP_URL;
const redirectUri = `${site}/api/login/callback`;

const step = name => process.stdout.write(`== ${name}\n`);

/** One browser: a cookie jar per origin (cookies are not shared across ports here as they would be in a browser, which is harmless: the names differ). */
const browser = () => {
  const jars = {};
  const remember = (url, response) => {
    const jar = jars[new URL(url).origin] = jars[new URL(url).origin] || {};
    response.headers.getSetCookie().forEach(line => {
      const [ pair ] = line.split(';');
      const at = pair.indexOf('=');
      if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) {
        delete jar[pair.slice(0, at)];
      } else {
        jar[pair.slice(0, at)] = pair.slice(at + 1);
      }
    });
  };
  const cookies = url => Object.entries(jars[new URL(url).origin] || {}).map(([ k, v ]) => `${k}=${v}`).join('; ');
  const request = async (method, url, { body, headers = {} } = {}) => {
    const init = { method, redirect: 'manual', headers: { Cookie: cookies(url), ...headers } };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers['Content-Type'] = init.headers['Content-Type'] || (typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json');
    }
    if (method !== 'GET') {
      init.headers['X-Requested-With'] = init.headers['X-Requested-With'] || 'XMLHttpRequest';
    }
    const response = await fetch(url, init);
    remember(url, response);
    const text = await response.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch (e) { /* html or text */ }
    return { status: response.status, headers: response.headers, body: parsed, text, url };
  };
  return { request, jars };
};

const unescapeHtml = s => s.replace(/&#0?39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const assertNoPhpErrors = (what, text) => {
  assert.ok(!/<b>(Fatal error|Warning|Parse error|Notice|Deprecated)<\/b>|PHP (Fatal|Parse) error/.test(String(text)),
    `${what}: PHP error in the page: ${String(text).slice(0, 400)}`);
};

/** The consent form of the OpenID Connect Server plugin: its action and fields. */
const readConsentForm = html => {
  const form = /<form method="post" action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/.exec(html);
  assert.ok(form, `no consent form in the page: ${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}`);
  const fields = new URLSearchParams();
  const inputs = form[2].matchAll(/<input\b[^>]*>/g);
  for (const [ tag ] of inputs) {
    const name = /name="([^"]*)"/.exec(tag);
    const value = /value="([^"]*)"/.exec(tag);
    if (name && /type="hidden"/.test(tag)) {
      fields.append(unescapeHtml(name[1]), unescapeHtml(value ? value[1] : ''));
    }
  }
  fields.append('authorize', 'Authorize');
  return { action: unescapeHtml(form[1]), body: fields.toString() };
};

/** Logs in on wp-login.php with the user's password, like the login form. */
const wpLogin = async (b, login, password) => {
  const page = await b.request('GET', `${wp}/wp-login.php`);
  assert.strictEqual(page.status, 200, 'wp-login.php');
  assertNoPhpErrors('wp-login.php', page.text);
  const form = new URLSearchParams({ log: login, pwd: password, 'wp-submit': 'Log In', redirect_to: `${wp}/wp-admin/`, testcookie: '1' });
  const posted = await b.request('POST', `${wp}/wp-login.php`, { body: form.toString() });
  assert.strictEqual(posted.status, 302, `WordPress login of ${login} did not redirect (status ${posted.status}): ${String(posted.text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}`);
  assert.ok(Object.keys(b.jars[new URL(wp).origin] || {}).some(n => n.startsWith('wordpress_logged_in_')), 'no wordpress_logged_in cookie');
};

/**
 * Follows the redirects from `url` (the API's /api/login, or the authorize URL) through WordPress, answering
 * its consent form, until the browser is sent to the site's callback. Returns the callback URL, with the
 * code, unvisited: the caller either lets the API have it or exchanges it itself.
 */
const authorize = async (b, url) => {
  for (let hop = 0; hop < 12; hop++) {
    const response = await b.request('GET', url);
    assertNoPhpErrors(url, response.text);
    if (response.status === 200) {
      const form = readConsentForm(response.text);
      const answered = await b.request('POST', form.action, { body: form.body });
      assert.strictEqual(answered.status, 302, `the consent form was not accepted (status ${answered.status}): ${String(answered.text).slice(0, 300)}`);
      url = new URL(answered.headers.get('location'), form.action).href;
    } else {
      assert.ok([ 301, 302, 303 ].includes(response.status), `${url} answered ${response.status}: ${String(response.text).slice(0, 300)}`);
      url = new URL(response.headers.get('location'), url).href;
    }
    if (url.startsWith(redirectUri)) {
      return url;
    }
  }
  throw new Error('too many redirects');
};

const decodeJwt = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));

/** Our own authorization code exchange: the claims WordPress puts in the ID token and the userinfo response. */
const issuedClaims = async (b, discovery) => {
  const state = `claims-${Math.random().toString(36).slice(2)}`;
  const query = new URLSearchParams({ response_type: 'code', client_id: env.WP_CLIENT_ID, redirect_uri: redirectUri, scope: 'openid profile email', state, nonce: 'n-0S6_WzA2Mj' });
  const callback = new URL(await authorize(b, `${discovery.authorization_endpoint}?${query}`));
  assert.strictEqual(callback.searchParams.get('state'), state);
  const code = callback.searchParams.get('code');
  assert.ok(code, 'no code in the callback');
  const form = { grant_type: 'authorization_code', code, redirect_uri: redirectUri };
  // As on the live site (opl-production-like.php), core answers client_secret_basic itself, with a 401, before the
  // plugin sees the request (so the code is not used up), and only client_secret_post reaches the plugin.
  const basic = Buffer.from(`${env.WP_CLIENT_ID}:${env.WP_CLIENT_SECRET}`).toString('base64');
  const refused = await b.request('POST', discovery.token_endpoint, {
    body: new URLSearchParams(form).toString(),
    headers: { Authorization: `Basic ${basic}`, Cookie: '' },
  });
  assert.strictEqual(refused.status, 401, `token endpoint with client_secret_basic: ${refused.status} ${refused.text}`);
  assert.strictEqual(refused.body && refused.body.code, 'invalid_username', `token endpoint with client_secret_basic: ${refused.text}`);
  const token = await b.request('POST', discovery.token_endpoint, {
    body: new URLSearchParams({ ...form, client_id: env.WP_CLIENT_ID, client_secret: env.WP_CLIENT_SECRET }).toString(),
    headers: { Cookie: '' },
  });
  assert.strictEqual(token.status, 200, `token endpoint: ${token.text}`);
  const idToken = decodeJwt(token.body.id_token);
  const userinfo = await b.request('GET', discovery.userinfo_endpoint, { headers: { Authorization: `Bearer ${token.body.access_token}`, Cookie: '' } });
  assert.strictEqual(userinfo.status, 200, `userinfo: ${userinfo.text}`);
  return { idToken, userinfo: userinfo.body, tokenResponse: Object.keys(token.body).sort() };
};

const describeClaims = claims => {
  const shown = {};
  Object.keys(claims).sort().forEach(k => {
    shown[k] = k === 'picture' ? '(gravatar URL)' : ([ 'iat', 'exp', 'auth_time', 'nonce' ].includes(k) ? '(…)' : claims[k]);
  });
  return shown;
};

const me = async b => (await b.request('GET', `${site}/api/me`)).body;

const main = async () => {
  const seen = {};

  step('discovery');
  const discoveryResponse = await fetch(`${wp}/.well-known/openid-configuration`);
  assert.strictEqual(discoveryResponse.status, 200);
  const discovery = await discoveryResponse.json();
  console.log(JSON.stringify(discovery));
  assert.strictEqual(discovery.issuer, `${wp}/`);
  [ 'authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri' ].forEach(k => assert.ok(discovery[k], k));
  assert.strictEqual((await fetch(discovery.jwks_uri)).status, 200);

  const users = [
    { key: 'administrator', login: env.WP_ADMIN_LOGIN, password: env.WP_ADMIN_PASSWORD, id: Number(env.WP_ADMIN_ID), name: env.WP_ADMIN_NAME, admin: true },
    { key: 'user', login: env.WP_USER_LOGIN, password: env.WP_USER_PASSWORD, id: Number(env.WP_USER_ID), name: env.WP_USER_NAME, admin: false },
  ];
  assert.ok(users.every(u => /\s/.test(u.name) && /[^\x00-\x7f]/.test(u.name)), 'test names have a space and a non-ASCII character');
  assert.ok(users[0].id !== users[1].id);

  for (const user of users) {
    step(`claims WordPress issues to the ${user.key} (own code exchange)`);
    const direct = browser();
    await wpLogin(direct, user.login, user.password);
    const claims = await issuedClaims(direct, discovery);
    seen[user.key] = { idToken: describeClaims(claims.idToken), userinfo: describeClaims(claims.userinfo), tokenResponse: claims.tokenResponse };
    console.log(JSON.stringify(seen[user.key]));
    // The plugin puts the profile claims (and so wp_user_id and wp_admin) in the userinfo response, not in the
    // ID token: the API falls back to userinfo when the ID token lacks wp_user_id (api/routes/auth.js). If a
    // claim is in the ID token it must agree with userinfo.
    const set = claims.userinfo;
    assert.strictEqual(set.wp_user_id, user.id, 'userinfo: wp_user_id is the WordPress user ID (integer)');
    assert.strictEqual(set.name, user.name, 'userinfo: name is the display name');
    assert.strictEqual(set.wp_admin, user.admin, 'userinfo: wp_admin is a boolean, true only for the administrator');
    assert.ok(set.sub !== undefined && set.sub !== '', 'userinfo: sub');
    assert.strictEqual(claims.idToken.sub, set.sub, 'the ID token and userinfo agree on sub');
    for (const k of [ 'wp_user_id', 'name', 'wp_admin' ]) {
      assert.ok(claims.idToken[k] === undefined || claims.idToken[k] === set[k], `ID token ${k} agrees with userinfo`);
    }
    assert.strictEqual(claims.idToken.iss, discovery.issuer);
    assert.strictEqual(claims.idToken.aud, env.WP_CLIENT_ID);
  }

  for (const user of users) {
    step(`sign in as the ${user.key} through the API`);
    const b = browser();
    assert.deepStrictEqual((await me(b)), { loggedIn: false });
    await wpLogin(b, user.login, user.password);
    const callback = await authorize(b, `${site}/api/login?provider=wordpress&returnTo=${encodeURIComponent('/patches/my-patches')}`);
    const done = await b.request('GET', callback);
    assert.strictEqual(done.status, 302, `callback answered ${done.status}: ${String(done.text).slice(0, 300)}`);
    assert.strictEqual(done.headers.get('location'), '/patches/my-patches', 'the API sent the browser back to returnTo, not to /login?error=');
    const current = await me(b);
    assert.strictEqual(current.loggedIn, true);
    assert.strictEqual(current.wpUserId, user.id, '/api/me wpUserId is the WordPress user ID');
    assert.strictEqual(current.displayName, user.name, '/api/me displayName');
    assert.strictEqual(current.isAdmin, user.admin, '/api/me isAdmin');

    if (!user.admin) {
      step('create and star a patch as the ordinary user');
      const created = await b.request('POST', `${site}/api/patches`, { body: { patch: { name: 'WordPress Flow Patch', description: 'd', instructions: 'i' } } });
      assert.strictEqual(created.status, 200, JSON.stringify(created.body));
      assert.deepStrictEqual(created.body.patch.author, { wordpressId: user.id });
      const id = created.body._id;
      const starred = await b.request('POST', `${site}/api/patch/${id}/star`);
      assert.strictEqual(starred.status, 200, JSON.stringify(starred.body));
      assert.strictEqual(starred.body.result.userId, user.id);
      const read = (await b.request('GET', `${site}/api/patch/${id}`)).body.result;
      assert.strictEqual(read.author.wordpressId, user.id, 'author.wordpressId is the WordPress user ID');
      assert.deepStrictEqual(read.starList.map(s => s.userId), [ user.id ]);
      const mine = (await b.request('GET', `${site}/api/authors?onlyForPublicPatches=0`)).body.result;
      assert.ok(mine.some(a => a.wordpressId === user.id && a.name === user.name), `author name in /api/authors: ${JSON.stringify(mine)}`);
      assert.strictEqual((await b.request('DELETE', `${site}/api/patch/${id}`)).status, 200);
    } else {
      assert.strictEqual((await b.request('POST', `${site}/api/patches`, { body: { patch: { name: 'Admin Patch' } } })).status, 200);
    }

    step(`log out the ${user.key}`);
    assert.strictEqual((await b.request('POST', `${site}/api/logout`)).status, 204);
    assert.deepStrictEqual(await me(b), { loggedIn: false });
    const logoutPage = await b.request('GET', `${wp}/wp-login.php?action=logout`);
    const link = /href="([^"]*action=logout[^"]*_wpnonce=[^"]*)"/.exec(logoutPage.text);
    assert.ok(link, 'the WordPress logout confirmation has a link');
    const loggedOut = await b.request('GET', new URL(unescapeHtml(link[1]), wp).href);
    assert.ok([ 200, 302 ].includes(loggedOut.status), `WordPress logout answered ${loggedOut.status}`);
    assert.ok(!Object.keys(b.jars[new URL(wp).origin] || {}).some(n => n.startsWith('wordpress_logged_in_')), 'WordPress cookie is gone');
  }

  fs.writeFileSync(process.env.CLAIMS_OUT, `${JSON.stringify({ discovery, claims: seen }, null, 2)}\n`);
  console.log('wordpress flow: ok');
};

main().catch(e => {
  console.error(`FAIL: ${e.stack || e}`);
  process.exit(1);
});
