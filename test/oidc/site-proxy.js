'use strict';

// Stands in for the site's reverse proxy in tests: /api/<path> goes to the API as /<path> (the API is mounted at
// the root behind it, as with nginx's `proxy_pass http://api/;`). Everything else is 404. 127.0.0.1 only.
//
//   node test/oidc/site-proxy.js <listen port> <api port>

const http = require('http');

const [ listen, target ] = process.argv.slice(2).map(Number);

const server = http.createServer((req, res) => {
  if (!req.url.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found\n');
  }
  const upstream = http.request({
    host: '127.0.0.1',
    port: target,
    method: req.method,
    path: req.url.slice('/api'.length),
    headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('bad gateway\n');
  });
  req.pipe(upstream);
});

server.listen(listen, '127.0.0.1', () => process.stdout.write(`LISTENING ${listen}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
