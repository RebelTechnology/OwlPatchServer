'use strict';

// A small OpenID Connect provider for tests: authorisation code flow with PKCE, RS256 ID tokens, discovery,
// JWKS and userinfo. It signs in whoever `identity` says, without asking anything. Binds to 127.0.0.1 only.
//
// In a test (same process):
//
//   const { createProvider } = require('../../test/oidc/provider');
//   const idp = createProvider({ clientId, clientSecret, redirectUris: [ uri ] });
//   await idp.start();               // idp.issuer is the issuer URL
//   idp.identity = { sub: 'u1', name: 'Ada', wp_user_id: 12 };   // the claims of the next sign-ins
//   idp.log                          // what was seen: [{ type: 'authorize'|'token'|..., ... }]
//   await idp.stop();
//
// As a process (the full check, a browser run):
//
//   node test/oidc/provider.js --port 4010 --client-id ID --client-secret SECRET --redirect-uri URI [--identity JSON]
//
//   Options `internalUrl` and `users` (the test server, test/preview/oidc-wrapper.js): when the issuer is a public
//   URL that only a browser reaches, `internalUrl` (e.g. http://127.0.0.1:3001) is where discovery tells a client to
//   send the token, userinfo and jwks requests, so the API reaches the provider locally while the browser is sent to
//   the public authorize URL; `users` makes /authorize show a page to pick whom to sign in as.
//
//   POST /__identity  (JSON claims) replaces the identity; GET /__identity shows it; {"deny": true} makes the
//   next sign-ins fail with access_denied.

const crypto = require('crypto');
const http = require('http');

const b64url = buffer => Buffer.from(buffer).toString('base64url');

const createProvider = (options = {}) => {
  const {
    host = '127.0.0.1',
    port = 0,
    clientId = 'mock-client',
    clientSecret = 'mock-secret',
    redirectUris = [],
    users = null, // [{ key, label, about, claims }]: /authorize offers them instead of signing in `identity`
  } = options;

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'mock-key-1';
  const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid, alg: 'RS256', use: 'sig' });

  const codes = new Map(); // code -> { claims, nonce, challenge, redirectUri }
  const tokens = new Map(); // access token -> claims
  const idp = {
    identity: options.identity || { sub: 'mock-user', name: 'Mock User' },
    log: [],
    issuer: null,
    server: null,
  };

  const sign = payload => {
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const body = b64url(JSON.stringify(payload));
    const signature = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey);
    return `${head}.${body}.${b64url(signature)}`;
  };

  const send = (res, status, body, headers = {}) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, headers));
    res.end(text);
  };

  const readBody = req => new Promise(resolve => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

  // client_secret_post only, like the WordPress provider as the live site runs it: there, core answers a request
  // carrying `Authorization: Basic` itself (application-password auth, a 401 invalid_username) and the plugin never
  // sees it. So a Basic header is refused here and the credentials are accepted only in the request body.
  const clientCredentials = (req, form) => {
    if (/^Basic /i.test(req.headers.authorization || '')) return { basic: true };
    return { id: form.get('client_id'), secret: form.get('client_secret') };
  };

  const esc = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const chooser = params => {
    const link = key => {
      const next = new URLSearchParams(params);
      next.set('as', key);
      return `?${next}`;
    };
    const items = users.map(u => `<li><a href="${esc(link(u.key))}" data-user="${esc(u.key)}"><b>${esc(u.label)}</b></a> ${esc(u.about || '')}</li>`);
    return `<!doctype html><html><head><meta charset="utf-8"><title>Test sign-in</title></head><body>` +
      `<h1>Test sign-in</h1><p>A test provider: pick who to sign in as. No password.</p><ul>${items.join('')}</ul></body></html>`;
  };

  const handle = async (req, res) => {
    const url = new URL(req.url, idp.issuer);

    if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      const server = options.internalUrl ? options.internalUrl.replace(/\/+$/, '') : idp.issuer;
      return send(res, 200, {
        issuer: idp.issuer,
        authorization_endpoint: `${idp.issuer}/authorize`,
        token_endpoint: `${server}/token`,
        userinfo_endpoint: `${server}/userinfo`,
        jwks_uri: `${server}/jwks`,
        response_types_supported: [ 'code' ],
        subject_types_supported: [ 'public' ],
        id_token_signing_alg_values_supported: [ 'RS256' ],
        // Both are advertised, as the WordPress plugin does: a client left on openid-client's default then picks
        // client_secret_basic (given only client_secret_post it would switch by itself and hide a regression).
        token_endpoint_auth_methods_supported: [ 'client_secret_basic', 'client_secret_post' ],
        code_challenge_methods_supported: [ 'S256' ],
        scopes_supported: [ 'openid', 'profile', 'email' ],
      });
    }

    if (req.method === 'GET' && url.pathname === '/jwks') {
      return send(res, 200, { keys: [ jwk ] });
    }

    if (req.method === 'GET' && url.pathname === '/authorize') {
      const q = url.searchParams;
      const redirectUri = q.get('redirect_uri');
      if (q.get('client_id') !== clientId || !redirectUris.includes(redirectUri)) {
        return send(res, 400, { error: 'invalid_request', error_description: 'unknown client or redirect_uri' });
      }
      let identity = idp.identity;
      if (users) {
        const chosen = users.find(u => u.key === q.get('as'));
        if (!chosen) {
          const params = new URLSearchParams(q);
          params.delete('as');
          return send(res, 200, chooser(params), { 'Content-Type': 'text/html; charset=utf-8' });
        }
        identity = chosen.claims;
      }
      const state = q.get('state');
      const back = new URL(redirectUri);
      if (state) {
        back.searchParams.set('state', state);
      }
      idp.log.push({ type: 'authorize', params: Object.fromEntries(q) });
      if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) {
        back.searchParams.set('error', 'invalid_request');
      } else if (identity.deny) {
        back.searchParams.set('error', 'access_denied');
      } else {
        const code = crypto.randomBytes(16).toString('hex');
        codes.set(code, { claims: Object.assign({}, identity), nonce: q.get('nonce'), challenge: q.get('code_challenge'), redirectUri });
        back.searchParams.set('code', code);
      }
      return send(res, 302, '', { Location: back.toString() });
    }

    if (req.method === 'POST' && url.pathname === '/token') {
      const form = new URLSearchParams(await readBody(req));
      const credentials = clientCredentials(req, form);
      const fail = (error, status = 400) => {
        idp.log.push({ type: 'token-error', error });
        return send(res, status, { error });
      };
      if (credentials.basic) return fail('invalid_username', 401);
      if (credentials.id !== clientId || credentials.secret !== clientSecret) {
        return fail('invalid_client', 401);
      }
      const entry = codes.get(form.get('code'));
      codes.delete(form.get('code')); // one use
      if (form.get('grant_type') !== 'authorization_code' || !entry || entry.redirectUri !== form.get('redirect_uri')) {
        return fail('invalid_grant');
      }
      const verifier = form.get('code_verifier') || '';
      if (b64url(crypto.createHash('sha256').update(verifier).digest()) !== entry.challenge) {
        return fail('invalid_grant'); // PKCE check
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = Object.assign({ iss: idp.issuer, aud: clientId, iat: now, exp: now + 300 }, entry.claims);
      delete claims.deny;
      if (entry.nonce) {
        claims.nonce = entry.nonce;
      }
      const accessToken = crypto.randomBytes(16).toString('hex');
      tokens.set(accessToken, entry.claims);
      idp.log.push({ type: 'token', pkce: true, sub: claims.sub });
      return send(res, 200, { access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: sign(claims) });
    }

    if (req.method === 'GET' && url.pathname === '/userinfo') {
      const claims = tokens.get((req.headers.authorization || '').replace(/^Bearer /i, ''));
      idp.log.push({ type: 'userinfo', ok: !!claims });
      return claims ? send(res, 200, claims) : send(res, 401, { error: 'invalid_token' });
    }

    if (url.pathname === '/__identity') {
      if (req.method === 'POST') {
        try {
          idp.identity = JSON.parse(await readBody(req));
        } catch (e) {
          return send(res, 400, { error: 'invalid JSON' });
        }
      }
      return send(res, 200, idp.identity);
    }

    return send(res, 404, { error: 'not_found' });
  };

  idp.start = () => new Promise((resolve, reject) => {
    idp.server = http.createServer((req, res) => {
      handle(req, res).catch(error => send(res, 500, { error: String(error && error.message) }));
    });
    idp.server.on('error', reject);
    idp.server.listen(port, host, () => {
      idp.issuer = `http://${host}:${idp.server.address().port}`;
      resolve(idp);
    });
  });

  idp.stop = () => new Promise(resolve => {
    if (!idp.server) {
      return resolve();
    }
    idp.server.closeAllConnections();
    idp.server.close(() => resolve());
  });

  return idp;
};

module.exports = { createProvider };

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = name => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const idp = createProvider({
    port: Number(arg('port') || 0),
    clientId: arg('client-id'),
    clientSecret: arg('client-secret'),
    redirectUris: args.flatMap((value, at) => (value === '--redirect-uri' ? [ args[at + 1] ] : [])),
    identity: arg('identity') ? JSON.parse(arg('identity')) : undefined,
  });
  idp.start().then(() => {
    process.stdout.write(`LISTENING ${idp.issuer}\n`);
  });
  const stop = () => idp.stop().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
