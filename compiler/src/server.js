'use strict';
// The compiler's HTTP service. Internal only: the API calls it over the compose network.
//
//   GET  /health   {"ok": true, "running": n, "maxConcurrent": n, "timeoutS": n, "platform", "image", "commit"}
//   POST /compile  JSON in (request.js), JSON out (compile.js); 200 also for a failed compile,
//                  400/413 for a bad request, 501 for a compilation type not wired yet,
//                  503 when maxConcurrent compiles are already running.

const http = require('http');

const config = require('./config');
const { parse, RequestError } = require('./request');
const { compile } = require('./compile');

function send(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length });
  res.end(data);
}

function fail(res, status, message) {
  send(res, status, { success: false, status, message });
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > max) {
        reject(new RequestError(413, 'the request is over ' + max + ' bytes'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function createServer(cfg) {
  let running = 0;
  return http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    try {
      if (url === '/health') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'GET only');
        return send(res, 200, { ok: true, running, maxConcurrent: cfg.maxConcurrent, timeoutS: cfg.timeoutS,
          platform: cfg.platform, image: cfg.image, commit: cfg.commit });
      }
      if (url !== '/compile') return fail(res, 404, 'not found');
      if (req.method !== 'POST') return fail(res, 405, 'POST only');
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) {
        return fail(res, 415, 'the body must be application/json');
      }
      // Claim a slot before reading the body, so a third request is refused at once.
      if (running >= cfg.maxConcurrent) {
        res.setHeader('Retry-After', '10');
        return fail(res, 503, 'The compiler is busy; try again shortly.');
      }
      running++;
      try {
        const raw = await readBody(req, cfg.maxBodyBytes);
        let body;
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch (e) {
          throw new RequestError(400, 'the body is not valid JSON');
        }
        const job = parse(body, cfg);
        const t0 = Date.now();
        const result = await compile(job, cfg);
        log(job.compilationType + ' "' + job.name + '": ' + (result.success ? 'ok' : result.message) + ' in ' + (Date.now() - t0) + ' ms');
        return send(res, 200, result);
      } finally {
        running--;
      }
    } catch (e) {
      if (e instanceof RequestError) return fail(res, e.status, e.message);
      log('error: ' + (e && e.stack ? e.stack : e));
      return fail(res, 500, 'internal error');
    }
  });
}

function log(msg) {
  process.stdout.write(new Date().toISOString() + ' ' + msg + '\n');
}

if (require.main === module) {
  let cfg;
  try {
    cfg = config.load();
  } catch (e) {
    process.stderr.write('compiler: ' + e.message + '\n');
    process.exit(2);
  }
  const server = createServer(cfg);
  // Longer than any compile, so a slow compile is never cut off by the server itself.
  server.timeout = (cfg.timeoutS + 60) * 1000;
  server.listen(cfg.port, cfg.host, () => log('compiler listening on ' + cfg.host + ':' + cfg.port +
    ', time-out ' + cfg.timeoutS + ' s, ' + cfg.maxConcurrent + ' at a time'));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = { createServer };
