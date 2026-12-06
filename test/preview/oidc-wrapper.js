'use strict';
// Runs the mock OIDC provider (test/oidc/provider.js) for the preview stack, with its issuer
// fixed to a public base so the operator's browser (through the tunnel) and the API (locally) use
// the same URLs. The provider binds 127.0.0.1 on a free port; the front door (test/preview-
// frontdoor.js) proxies <base>/oidc/* to it (stripping /oidc), so the discovery document, the
// authorize/token/userinfo/jwks endpoints and the id_token `iss` all read <base>/oidc.
//
//   node test/preview/oidc-wrapper.js --base https://<tunnel-or-site> --client-id ID --client-secret SECRET
//                                     [--local http://127.0.0.1:<port>] [--users]
//
// It signs in a single fixed admin identity (no credentials, no prompts): this is a demo provider
// for local preview only. With --users (the test server, issue97) the sign-in page offers the test users below
// instead: an admin, an author and a plain user. With --local, the discovery document sends the token, userinfo and
// jwks requests to that local URL (the API reaches the provider there), while the issuer and the authorize URL stay
// on the public base (the browser reaches them through the tunnel). Prints `LISTENING <local-port> <issuer>` once up.

const { createProvider } = require('../oidc/provider');

const args = process.argv.slice(2);
const arg = name => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

const base = (arg('base') || '').replace(/\/+$/, '');
if (!base) {
  process.stderr.write('oidc-wrapper: --base is required\n');
  process.exit(2);
}
const issuer = `${base}/oidc`;

// The test users (--users). 4242 is the admin test/preview/seed-and-build.js seeds with; 4243 is the author of the
// fixture patches seed-and-build.js hands over; 4244 owns nothing.
const testUsers = [
  { key: 'admin', label: 'Preview Admin', about: 'an administrator: can edit and delete every patch',
    claims: { sub: 'preview-admin', name: 'Preview Admin', wp_user_id: 4242, wp_admin: true } },
  { key: 'author', label: 'Preview Author', about: 'owns some of the seeded patches (CppTest, FaustTest, HeavyPd)',
    claims: { sub: 'preview-author', name: 'Preview Author', wp_user_id: 4243, wp_admin: false } },
  { key: 'user', label: 'Preview Plain User', about: 'owns no patches',
    claims: { sub: 'preview-user', name: 'Preview Plain User', wp_user_id: 4244, wp_admin: false } },
];

const idp = createProvider({
  internalUrl: arg('local'),
  users: args.includes('--users') ? testUsers : null,
  port: Number(arg('port') || 0),
  clientId: arg('client-id'),
  clientSecret: arg('client-secret'),
  redirectUris: [ `${base}/api/login/callback` ],
  // A fixed admin so every seeded patch is editable and the Load/Run and preview controls are shown.
  identity: { sub: 'preview-admin', name: 'Preview Operator', wp_user_id: 4242, wp_admin: true },
});

idp.start().then(() => {
  const localPort = idp.server.address().port;
  // Override the issuer so all advertised URLs are the public base; the front door maps them back.
  idp.issuer = issuer;
  process.stdout.write(`LISTENING ${localPort} ${issuer}\n`);
});

const stop = () => idp.stop().then(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
