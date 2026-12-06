'use strict';
// The test server's sign-in (issue97), offline: starts the mock provider as the test server's app container does
// (test/preview/oidc-wrapper.js with the tunnel's URL, stubbed here, as --base, its own loopback URL as --local, and
// --users) and checks what a browser on the tunnel and the API on loopback would each see.
//
//   node test/testserver-login-check.js
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const net = require('net');
const assert = require('assert');

const BASE = 'https://stub-opl.example.test'; // the stubbed tunnel
const free = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const b64url = buffer => Buffer.from(buffer).toString('base64url');

const main = async () => {
  const port = await free();
  const local = `http://127.0.0.1:${port}`;
  const child = spawn('node', [ path.join(__dirname, 'preview/oidc-wrapper.js'), '--port', String(port), '--base', BASE,
    '--local', local, '--users', '--client-id', 'c', '--client-secret', 's' ], { stdio: [ 'ignore', 'pipe', 'inherit' ] });
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('provider exited'))); });

    // What the API sees: it discovers the provider on loopback and is sent back there for the token, userinfo and keys;
    // the issuer and the authorize URL (the browser's) are the public ones.
    const doc = await (await fetch(`${local}/.well-known/openid-configuration`)).json();
    assert.strictEqual(doc.issuer, `${BASE}/oidc`, 'the issuer is not the public base');
    assert.strictEqual(doc.authorization_endpoint, `${BASE}/oidc/authorize`, 'the browser is not sent to the public base');
    for (const key of [ 'token_endpoint', 'userinfo_endpoint', 'jwks_uri' ]) {
      assert.ok(doc[key].startsWith(`${local}/`), `${key} ${doc[key]} is not on loopback`);
    }

    const verifier = b64url(crypto.randomBytes(32));
    const params = new URLSearchParams({
      client_id: 'c', redirect_uri: `${BASE}/api/login/callback`, response_type: 'code', scope: 'openid', state: 'st', nonce: 'no',
      code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    });
    // What the browser sees at the authorize URL: a page choosing between the three test users, not a sign-in.
    const page = await fetch(`${local}/authorize?${params}`, { redirect: 'manual' });
    assert.strictEqual(page.status, 200, 'the authorize URL did not show the user choice');
    const html = await page.text();
    const keys = [ ...html.matchAll(/data-user="([a-z]+)"/g) ].map(m => m[1]);
    assert.deepStrictEqual(keys, [ 'admin', 'author', 'user' ], 'the choice is not admin, author, plain user');
    const hrefs = [ ...html.matchAll(/href="([^"]+)"/g) ].map(m => m[1].replace(/&amp;/g, '&'));

    const expected = { admin: [ 4242, true ], author: [ 4243, false ], user: [ 4244, false ] };
    for (const [ index, key ] of keys.entries()) {
      assert.ok(hrefs[index].startsWith('?'), 'a choice link is not relative to the authorize URL (it must stay on the public origin)');
      const answer = await fetch(`${local}/authorize${hrefs[index]}`, { redirect: 'manual' });
      assert.strictEqual(answer.status, 302, `choosing ${key} did not redirect`);
      const back = new URL(answer.headers.get('location'));
      assert.strictEqual(`${back.origin}${back.pathname}`, `${BASE}/api/login/callback`, `${key}: redirected away from the public callback`);
      assert.strictEqual(back.searchParams.get('state'), 'st');
      const token = await fetch(doc.token_endpoint, { method: 'POST', body: new URLSearchParams({
        grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: `${BASE}/api/login/callback`,
        client_id: 'c', client_secret: 's', code_verifier: verifier }) });
      assert.strictEqual(token.status, 200, `${key}: the token request failed`);
      const claims = JSON.parse(Buffer.from((await token.json()).id_token.split('.')[1], 'base64url').toString());
      assert.strictEqual(claims.iss, `${BASE}/oidc`, `${key}: the id token's issuer is not the public one`);
      assert.deepStrictEqual([ claims.wp_user_id, claims.wp_admin ], expected[key], `${key}: wrong claims ${JSON.stringify(claims)}`);
      assert.strictEqual(claims.nonce, 'no');
    }

    const other = await fetch(`${local}/authorize?${new URLSearchParams({ ...Object.fromEntries(params), redirect_uri: 'http://127.0.0.1:1/x' })}`);
    assert.strictEqual(other.status, 400, 'a redirect_uri off the public base was accepted');
    process.stdout.write('ok: the provider advertises the public issuer and authorize URL, loopback for the API, and signs in each chosen test user\n');
  } finally {
    child.kill('SIGTERM');
  }
};

main().catch(error => {
  process.stderr.write(`testserver-login-check: ${error && error.stack || error}\n`);
  process.exit(1);
});
