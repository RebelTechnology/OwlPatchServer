'use strict';

// '/' in a patch's file names through the real deploy/nginx/default.conf and security-headers.conf (review F5 of the
// cycle 32 nested-names security review). nginx is not the preview front door: it decodes %2F, resolves `..` and
// `.`, merges slashes and refuses NUL and bad escapes itself, before the API sees the path. Every row of TABLE is one
// raw path below /api/patch/<id>/files/, sent as GET (signed out) and as PUT (If-None-Match: *, the owner), with
// the answer nginx gives in front of the API; the flow fails on any deviation. At the end nothing was written
// outside the patch's directory and the patch's directory and `github` list hold exactly the expected names.
// Started by ci/full.d/77-nested-files.sh, which sets:
//
//   NGINX_URL    nginx's origin (the image of deploy/web.Dockerfile, the repository's config mounted unchanged)
//   SITE_URL     the preview front door's origin (PUBLIC_BASE_URL: sign-in goes through it)
//   IDP_URL      the mock provider's origin (its /__identity sets who signs in next)
//   UPLOAD_DIR   the API's UPLOAD_PATH
//   OUTSIDE_DIR  a directory next to it, where a secret is planted

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const nginx = process.env.NGINX_URL;
const site = process.env.SITE_URL;
const idp = process.env.IDP_URL;
const uploads = process.env.UPLOAD_DIR;
const outside = process.env.OUTSIDE_DIR;

const jar = {};
const remember = headers => {
  headers.getSetCookie().forEach(line => {
    const [ pair ] = line.split(';');
    const at = pair.indexOf('=');
    jar[pair.slice(0, at)] = pair.slice(at + 1);
  });
};
const cookieHeader = () => Object.entries(jar).map(([ k, v ]) => `${k}=${v}`).join('; ');

/** A request to nginx with the path sent exactly as given: no client-side URL parsing or normalising. */
const raw = (method, rawPath, { body, headers = {}, signedIn = true } = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(nginx);
  const all = { ...headers };
  if (signedIn && cookieHeader()) {
    all.Cookie = cookieHeader();
  }
  if (method !== 'GET' && method !== 'HEAD') {
    all['X-Requested-With'] = 'XMLHttpRequest';
  }
  if (body !== undefined) {
    all['Content-Type'] = all['Content-Type'] || 'text/plain';
    all['Content-Length'] = Buffer.byteLength(body);
  }
  const req = http.request({ host: hostname, port, method, path: rawPath, headers: all }, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch (e) { /* not JSON */ }
      resolve({ status: res.statusCode, headers: res.headers, text, body: parsed });
    });
  });
  req.on('error', reject);
  if (body !== undefined) {
    req.write(body);
  }
  req.end();
});

/** Signs in through the front door (the API's PUBLIC_BASE_URL); the session cookie is for 127.0.0.1, any port. */
const signIn = async identity => {
  await fetch(`${idp}/__identity`, { method: 'POST', body: JSON.stringify(identity) });
  let url = `${site}/api/login?provider=wordpress`;
  for (let hop = 0; hop < 8; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: { Cookie: cookieHeader() } });
    remember(response.headers);
    const location = response.headers.get('location');
    assert.ok(location, `no redirect from ${url} (status ${response.status})`);
    if (location.startsWith('/')) {
      return;
    }
    url = location;
  }
  throw new Error('too many redirects');
};

const tag = text => `"${crypto.createHash('sha256').update(text).digest('hex')}"`;
const tree = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);
const step = name => process.stdout.write(`== ${name}\n`);

const VOICE = '#N canvas 0 50 450 300 12;\n#X obj 30 60 osc~ 440;\n';
const PASSWD = '#N canvas 0 50 450 300 12;\n#X text 1 1 passwd;\n';

// What an answer is. `api(status, message)`: the API's JSON error; `nginx400`: nginx's own HTML 400 page (the API
// never sees the request); `decode400`: Express could not decode a segment; `file(name)`: the stored file `name`,
// served (GET 200) or already there (PUT 412 with its tag); `created(name)`: PUT 201 of `name`.
const api = (status, message) => ({ kind: 'api', status, message });
const nginx400 = { kind: 'nginx', status: 400 };
const decode400 = { kind: 'decode', status: 400 };
const file = name => ({ kind: 'file', name });
const created = name => ({ kind: 'created', name });
const missing = api(404, 'File not found.');
const noRoute = api(404, 'Not Found');
const invalidName = api(400, 'Invalid file name.');

// The nginx column of the review's table (nested-names-review.md, run1.out), on a patch that holds lib/voice.pd.
// Each row: the raw rest of /api/patch/<id>/files/<rest>, then the GET and the PUT answer, in this order.
const TABLE = [
  // .. and %2e%2e: nginx resolves them first, so the API sees another route of the patch, or none.
  [ '..%2f..%2fetc%2fpasswd.pd', noRoute, noRoute ],
  [ '%2e%2e/%2e%2e/secret.pd', api(400, 'Invalid patch ID.'), api(400, 'Invalid patch ID.') ],
  [ '../../secret.pd', api(400, 'Invalid patch ID.'), api(400, 'Invalid patch ID.') ],
  [ 'lib/%2e%2e/%2e%2e/secret.pd', noRoute, noRoute ],
  [ '../secret.pd', noRoute, noRoute ],
  [ 'lib/../../secret.pd', noRoute, noRoute ],
  [ '.%2e/secret.pd', noRoute, noRoute ],
  [ '%2e./secret.pd', noRoute, noRoute ],
  // %2F: nginx decodes it, so it is the nested name (docs/api.md, "File names").
  [ 'lib%2fvoice.pd', file('lib/voice.pd'), file('lib/voice.pd') ],
  [ 'lib%2Fvoice.pd', file('lib/voice.pd'), file('lib/voice.pd') ],
  // Backslash.
  [ 'lib%5cvoice.pd', missing, invalidName ],
  [ 'lib\\voice.pd', missing, invalidName ],
  // NUL: nginx's own 400.
  [ 'a%00.pd', nginx400, nginx400 ],
  [ 'a.pd%00', nginx400, nginx400 ],
  [ 'lib/%00/x.pd', nginx400, nginx400 ],
  // Absolute: nginx merges the slashes, so it is a nested name inside the patch.
  [ '%2Fetc%2Fpasswd.pd', missing, created('etc/passwd.pd') ],
  [ '/etc/passwd.pd', file('etc/passwd.pd'), file('etc/passwd.pd') ],
  [ '//etc/passwd.pd', file('etc/passwd.pd'), file('etc/passwd.pd') ],
  // Double encoding, overlong UTF-8, look-alike slashes and dots.
  [ '%252e%252e/secret.pd', missing, invalidName ],
  [ '%252Fx.pd', missing, invalidName ],
  [ '%c0%ae%c0%ae/secret.pd', decode400, decode400 ],
  [ '%ef%bc%8fx.pd', missing, invalidName ],
  [ '%e2%80%a5/x.pd', missing, invalidName ],
  // Trailing `/` or `.`, empty and `.` segments (one name, one lock: the same file and tag), a query.
  [ 'lib/voice.pd/', missing, invalidName ],
  [ 'lib/voice.pd.', missing, api(400, 'File extension not valid.') ],
  [ 'lib//voice.pd', file('lib/voice.pd'), file('lib/voice.pd') ],
  [ 'lib/./voice.pd', file('lib/voice.pd'), file('lib/voice.pd') ],
  [ 'lib/voice.pd?x=1', file('lib/voice.pd'), file('lib/voice.pd') ],
  // Characters outside the name rule.
  ...[ 'lib/voice.pd%3fx', 'lib/voice.pd%23x', 'lib/voice.pd;x', 'lib/vo%0aice.pd', 'lib/vo%0dice.pd', 'lib/vo%20ice.pd',
    'lib/$(id).pd', 'lib/`id`.pd', 'lib/a%27b.pd', 'lib/~x.pd' ].map(rest => [ rest, missing, invalidName ]),
  // Bad percent escapes: nginx's own 400, or Express's decode error.
  [ 'a%.pd', nginx400, nginx400 ],
  [ '%', nginx400, nginx400 ],
  [ '%zz.pd', nginx400, nginx400 ],
  [ 'lib/%c3%28.pd', decode400, decode400 ],
  // Valid names, harmless on Linux: stored inside the patch.
  [ 'lib/-rf.pd', missing, created('lib/-rf.pd') ],
  [ 'nul/x.pd', missing, created('nul/x.pd') ],
  [ 'CON.pd', missing, created('CON.pd') ],
  // Not a source file type.
  [ 'lib/x.php', missing, api(400, 'File type not allowed.') ],
  [ 'lib/x.pd.php', missing, api(400, 'File type not allowed.') ],
  [ 'lib/x.PHP', missing, api(400, 'File type not allowed.') ],
  // Depth and length: three segments and 200 characters at most.
  [ 'a/b/c/d.pd', missing, invalidName ],
  [ 'a/b/c.pd', missing, created('a/b/c.pd') ],
  [ 'x'.repeat(201) + '.pd', missing, invalidName ],
  [ 'x'.repeat(196) + '.pd', missing, created('x'.repeat(196) + '.pd') ],
  [ 'x/x/' + 'y'.repeat(190) + '.pd', missing, created('x/x/' + 'y'.repeat(190) + '.pd') ],
  [ ('x'.repeat(100) + '/').repeat(2) + 'y.pd', missing, invalidName ],
];

const main = async () => {
  step(`nginx at ${nginx}: healthz`);
  assert.strictEqual((await raw('GET', '/healthz', { signedIn: false })).text, 'ok\n');

  step('sign in (mock OIDC, WordPress) and create a patch through nginx');
  await signIn({ sub: 'wp-62', name: 'Nested Files Nginx User', wp_user_id: 62 });
  assert.ok(jar.opl_session, 'a session cookie was set');
  const made = await raw('POST', '/api/patches', { body: JSON.stringify({ patch: { name: 'Nested files nginx', compilationType: 'pd' } }), headers: { 'Content-Type': 'application/json' } });
  assert.strictEqual(made.status, 200, made.text);
  const id = made.body._id;
  const files = `/api/patch/${id}/files`;
  const dir = path.join(uploads, id);
  const put = (rest, body) => raw('PUT', `${files}/${rest}`, { body, headers: { 'If-None-Match': '*' } });

  step('PUT lib/voice.pd');
  assert.strictEqual((await put('lib/voice.pd', VOICE)).status, 201);

  fs.writeFileSync(path.join(uploads, 'secret.pd'), 'secret');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.pd'), 'secret');
  const others = () => tree(uploads).filter(entry => entry !== id && !entry.startsWith(`${id}/`));
  const before = { uploads: others(), outside: tree(outside) };
  const contents = { 'lib/voice.pd': VOICE };
  const listed = [ `${files}/lib/voice.pd` ];

  step(`the table: ${TABLE.length} paths, GET signed out and PUT as the owner`);
  const deviations = [];
  const check = (label, answer, expected) => {
    const problems = [];
    if (expected.kind === 'file') {
      const want = answer.headers.etag === tag(contents[expected.name]);
      if (label === 'GET') {
        if (answer.status !== 200 || answer.text !== contents[expected.name] || !want) {
          problems.push(`want 200 with ${expected.name}`);
        }
      } else if (answer.status !== 412 || !want) {
        problems.push(`want 412 with the tag of ${expected.name}`);
      }
    } else if (expected.kind === 'created') {
      if (answer.status !== 201 || !answer.body || answer.body.name !== expected.name || answer.body.path !== `${files}/${expected.name}`) {
        problems.push(`want 201 creating ${expected.name}`);
      }
    } else if (answer.status !== expected.status) {
      problems.push(`want ${expected.status}`);
    } else if (expected.kind === 'api' && !(answer.body && answer.body.message === expected.message)) {
      problems.push(`want the API's "${expected.message}"`);
    } else if (expected.kind === 'nginx' && !(answer.body === null && /<h1>400 Bad Request<\/h1>/.test(answer.text))) {
      problems.push('want nginx\'s own 400 page');
    } else if (expected.kind === 'decode' && !(answer.body && /^Failed to decode param /.test(answer.body.message))) {
      problems.push('want Express\'s decode error');
    }
    if (answer.text.includes('secret')) {
      problems.push('the secret was served');
    }
    return problems;
  };
  for (const [ rest, onGet, onPut ] of TABLE) {
    const content = `#N canvas 0 50 450 300 12;\n#X text 1 1 ${crypto.randomBytes(4).toString('hex')};\n`;
    const read = await raw('GET', `${files}/${rest}`, { signedIn: false });
    const write = await put(rest, onPut.kind === 'created' && onPut.name === 'etc/passwd.pd' ? PASSWD : content);
    if (onPut.kind === 'created' && write.status === 201) {
      contents[onPut.name] = onPut.name === 'etc/passwd.pd' ? PASSWD : content;
      listed.push(`${files}/${onPut.name}`);
    }
    const problems = [ ...check('GET', read, onGet), ...check('PUT', write, onPut) ];
    const shown = JSON.stringify(rest.length > 60 ? `${rest.slice(0, 20)}...(${rest.length})` : rest);
    process.stdout.write(`${problems.length ? 'DEVIATES' : 'ok      '} ${shown.padEnd(44)} GET ${read.status} PUT ${write.status}${problems.length ? `: ${problems.join('; ')}` : ''}\n`);
    if (problems.length) {
      deviations.push(`${shown}: GET ${read.status} PUT ${write.status} ${write.text.slice(0, 120)}: ${problems.join('; ')}`);
    }
  }
  assert.deepStrictEqual(deviations, [], `nginx deviates from the review's table:\n${deviations.join('\n')}`);

  step('nothing outside the patch\'s directory; the directory and github hold exactly the stored names');
  assert.deepStrictEqual(others(), before.uploads, 'nothing was written below the upload root, outside the patch');
  assert.deepStrictEqual(tree(outside), before.outside, 'nothing was written outside the upload root');
  assert.strictEqual(fs.readFileSync(path.join(uploads, 'secret.pd'), 'utf8'), 'secret');
  assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.pd'), 'utf8'), 'secret');
  const names = Object.keys(contents);
  const folders = new Set();
  names.forEach(name => name.split('/').slice(0, -1).forEach((_, i, segments) => folders.add(segments.slice(0, i + 1).join('/'))));
  assert.deepStrictEqual(tree(dir), [ ...names, ...folders ].sort());
  names.forEach(name => assert.strictEqual(fs.readFileSync(path.join(dir, ...name.split('/')), 'utf8'), contents[name], name));
  const patch = await raw('GET', `/api/patch/${id}`);
  assert.deepStrictEqual(patch.body.result.github, listed);

  step('delete the patch through nginx: its folder goes too');
  assert.strictEqual((await raw('DELETE', `/api/patch/${id}`)).status, 200);
  assert.strictEqual(fs.existsSync(dir), false);
  fs.rmSync(path.join(uploads, 'secret.pd'));
  fs.rmSync(path.join(outside, 'secret.pd'));
};

main().then(() => process.stdout.write('nested files through nginx: ok\n'), error => {
  process.stderr.write(`nested files through nginx: ${error.stack || error}\n`);
  process.exit(1);
});
