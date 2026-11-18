'use strict';
// Talks to the compiler from inside its own container (it runs with no network, so the check
// `docker exec`s this). Runs on the image's Node 12.
//
//   node post.js health              waits up to 60 s for GET /health
//   node post.js compile REQ.json    POST /compile; prints `HTTP <status>` then the body

const http = require('http');
const fs = require('fs');

const port = parseInt(process.env.COMPILER_PORT || '8080', 10);

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, timeout: 600000,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {} }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.end(body);
  });
}

async function main() {
  const what = process.argv[2];
  if (what === 'health') {
    const until = Date.now() + 60000;
    for (;;) {
      try {
        const r = await request('GET', '/health');
        if (r.status === 200) { process.stdout.write(r.body + '\n'); return; }
      } catch (e) { /* not up yet */ }
      if (Date.now() > until) throw new Error('the compiler did not answer /health');
      await new Promise(r => setTimeout(r, 500));
    }
  }
  if (what === 'compile') {
    const r = await request('POST', '/compile', fs.readFileSync(process.argv[3]));
    process.stdout.write('HTTP ' + r.status + '\n' + r.body + '\n');
    return;
  }
  throw new Error('usage: node post.js health | compile REQ.json');
}

main().catch(e => { process.stderr.write(e.message + '\n'); process.exit(1); });
