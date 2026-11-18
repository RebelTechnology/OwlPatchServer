'use strict';

/**
 * A small HTTP client for the parity check: one request at a time, a cookie jar, `X-Requested-With` on writes
 * (docs/api.md, "Conventions"), and the sign-in through the mock OpenID Connect provider of
 * deploy/docker-compose.oidc-mock.yml (as test/deploy-flow.js does it).
 */

const { execFileSync } = require('child_process');

const client = base => {
  const jar = new Map();
  const remember = response => {
    response.headers.getSetCookie().forEach(line => {
      const [ pair ] = line.split(';');
      const at = pair.indexOf('=');
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    });
  };

  const call = async (method, url, { json, timeoutMs = 30000 } = {}) => {
    const headers = {};
    if (jar.size) {
      headers.Cookie = [ ...jar ].map(([ k, v ]) => `${k}=${v}`).join('; ');
    }
    if (method !== 'GET' && method !== 'HEAD') {
      headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const response = await fetch(base + url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    remember(response);
    const buffer = Buffer.from(await response.arrayBuffer());
    let parsed = null;
    try {
      parsed = JSON.parse(buffer.toString('utf8'));
    } catch (e) { /* not JSON */ }
    return { status: response.status, headers: response.headers, buffer, body: parsed };
  };

  /**
   * Signs in through the mock provider in container `oidcContainer` as `identity` (its claims). The provider
   * listens inside the API's network namespace; its endpoints are reached with `docker exec`.
   */
  const signIn = async (oidcContainer, identity) => {
    const inProvider = (script, ...args) => execFileSync('docker', [ 'exec', oidcContainer, 'node', '-e', script, ...args ], { encoding: 'utf8' });
    inProvider('fetch("http://127.0.0.1:4010/__identity", { method: "POST", body: process.argv[1] })' +
      '.then(r => { if (r.status !== 200) process.exit(1); }, () => process.exit(1))', JSON.stringify(identity));
    const login = await call('GET', '/api/login?provider=wordpress&returnTo=/');
    if (login.status !== 302) {
      throw new Error(`GET /api/login: ${login.status}`);
    }
    const hop = inProvider('fetch(process.argv[1], { redirect: "manual" })' +
      '.then(r => process.stdout.write(r.status + " " + r.headers.get("location")), () => process.exit(1))',
    login.headers.get('location'));
    const [ status, callback ] = hop.split(' ');
    if (status !== '302' || !callback.startsWith(`${base}/api/login/callback?`)) {
      throw new Error(`the provider's authorize answered ${hop}`);
    }
    const back = await call('GET', callback.slice(base.length));
    if (back.status !== 302) {
      throw new Error(`the login callback answered ${back.status}`);
    }
    const me = await call('GET', '/api/me');
    if (!me.body || me.body.loggedIn !== true) {
      throw new Error(`not signed in: ${me.buffer.toString('utf8').slice(0, 200)}`);
    }
    return me.body;
  };

  return { call, signIn, jar };
};

module.exports = { client };
