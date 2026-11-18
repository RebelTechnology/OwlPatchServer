'use strict';

// A tiny stand-in for GitHub's contents API, for the functional UI check (test/func-migrated.sh). The create
// UI's compile path lets a patch name a github.com source link; api/lib/patch-sources.js then resolves it
// through GITHUB_API_URL (default https://api.github.com), the contents API:
//
//   GET <GITHUB_API_URL>/repos/<owner>/<repo>/contents/<path>?ref=<branch>  ->  { "content": "<base64>" }
//
// Pointing GITHUB_API_URL at this mock keeps the check offline and deterministic (the gate never reaches a
// third party), while still exercising the real UI -> API -> github-resolution -> compiler chain. test/func-
// migrated.sh runs it on the host next to the API (node), which reaches it at 127.0.0.1:<port>. It serves one
// or more files given on the command line, each as --file <contents-path>=<local-file>, and 404s anything else.
// Binds to 127.0.0.1 only.
//
//   node test/github/contents-mock.js --port 8090 --file OwlPatches/blob-src/GainCurve.h=/abs/GainCurve.h
//
// The key is the contents-API path (the part after /repos/<owner>/<repo>/contents/, without the ?ref=). The
// matching github.com blob URL the UI adds is https://github.com/<owner>/<repo>/blob/<branch>/<path>.

const fs = require('fs');
const http = require('http');

const args = process.argv.slice(2);
const opt = name => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const port = Number(opt('port') || 0);

// Every --file key=path pair.
const files = new Map();
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file') {
    const spec = args[i + 1] || '';
    const eq = spec.indexOf('=');
    if (eq < 0) {
      process.stderr.write(`contents-mock: bad --file ${spec}\n`);
      process.exit(2);
    }
    files.set(spec.slice(0, eq), spec.slice(eq + 1));
  }
}
if (!files.size) {
  process.stderr.write('contents-mock: at least one --file <path>=<file> is required\n');
  process.exit(2);
}

const CONTENTS = /^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = CONTENTS.exec(url.pathname);
  const send = (status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/vnd.github+json', 'Cache-Control': 'no-store' });
    res.end(text);
  };
  if (req.method !== 'GET' || !match) {
    return send(404, { message: 'Not Found' });
  }
  const wanted = decodeURIComponent(match[1]);
  const local = files.get(wanted);
  if (!local) {
    process.stderr.write(`contents-mock: no file for ${wanted}\n`);
    return send(404, { message: 'Not Found' });
  }
  let content;
  try {
    content = fs.readFileSync(local);
  } catch (e) {
    return send(500, { message: String(e && e.message) });
  }
  return send(200, {
    name: wanted.split('/').pop(),
    path: wanted,
    type: 'file',
    encoding: 'base64',
    content: content.toString('base64'),
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`LISTENING http://127.0.0.1:${server.address().port}\n`);
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
