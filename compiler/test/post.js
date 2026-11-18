'use strict';
// Talks to the compiler from inside its own container (it runs with no network, so the check
// `docker exec`s this). Runs on the image's Node 12.
//
//   node post.js health              waits up to 60 s for GET /health
//   node post.js compile REQ.json    POST /compile; prints `HTTP <status>` then the body
//   node post.js busy REQ.json       checks the concurrency limit: starts maxConcurrent compiles of
//                                    REQ.json, waits until /health shows them running, then expects
//                                    a further request to get 503 with Retry-After at once, and the
//                                    running ones to finish with 200 and success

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

function requestFull(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, timeout: 600000,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {} }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.end(body);
  });
}

async function busy(file) {
  const body = fs.readFileSync(file);
  const health = JSON.parse((await request('GET', '/health')).body);
  const n = health.maxConcurrent;
  const running = [];
  for (let i = 0; i < n; i++) running.push(requestFull('POST', '/compile', body));
  const until = Date.now() + 20000;
  for (;;) {
    const h = JSON.parse((await request('GET', '/health')).body);
    if (h.running === n) break;
    if (Date.now() > until) throw new Error('/health never showed ' + n + ' compiles running (running ' + h.running + ')');
    await new Promise(r => setTimeout(r, 50));
  }
  const t0 = Date.now();
  const extra = await requestFull('POST', '/compile', body);
  const waited = Date.now() - t0;
  if (extra.status !== 503) throw new Error('compile number ' + (n + 1) + ' got HTTP ' + extra.status + ', expected 503');
  if (!extra.headers['retry-after']) throw new Error('the 503 has no Retry-After header');
  if (waited > 2000) throw new Error('the 503 took ' + waited + ' ms');
  const done = await Promise.all(running);
  done.forEach((r, i) => {
    const j = JSON.parse(r.body);
    if (r.status !== 200 || j.success !== true) throw new Error('running compile ' + i + ' ended with HTTP ' + r.status + ' ' + r.body.slice(0, 300));
  });
  const after = JSON.parse((await request('GET', '/health')).body);
  if (after.running !== 0) throw new Error('running is ' + after.running + ' after all compiles ended');
  const again = await requestFull('POST', '/compile', body);
  if (again.status !== 200) throw new Error('a compile after the burst got HTTP ' + again.status);
  process.stdout.write(n + ' running -> compile ' + (n + 1) + ' got 503 (Retry-After ' + extra.headers['retry-after'] +
    ') in ' + waited + ' ms; the ' + n + ' finished with success; the next one was accepted\n');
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
  if (what === 'busy') return busy(process.argv[3]);
  throw new Error('usage: node post.js health | compile REQ.json | busy REQ.json');
}

main().catch(e => { process.stderr.write(e.message + '\n'); process.exit(1); });
