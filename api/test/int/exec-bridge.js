'use strict';
// Lets the API on the host reach a compiler container that has no network (`--network none`): listens on
// 127.0.0.1:<port> and carries each connection over `docker exec -i <container> node -e <pipe>` to the
// service's 127.0.0.1:8080 inside the container. Nothing is published and the container stays offline.
//
//   node exec-bridge.js <container> <port>

const net = require('net');
const { spawn } = require('child_process');

const [ container, port ] = process.argv.slice(2);
if (!container || !port) {
  process.stderr.write('usage: node exec-bridge.js <container> <port>\n');
  process.exit(2);
}

// Runs on the image's Node 12: stdin to the service, the service to stdout, then exit once both are done.
const PIPE = `
const s = require('net').connect(8080, '127.0.0.1');
process.stdin.pipe(s);
s.pipe(process.stdout);
s.on('error', e => { process.stderr.write(String(e) + '\\n'); process.exit(1); });
s.on('close', () => process.stdout.write('', () => process.exit(0)));
`;

const server = net.createServer(socket => {
  const child = spawn('docker', [ 'exec', '-i', container, 'node', '-e', PIPE ], { stdio: [ 'pipe', 'pipe', 'inherit' ] });
  socket.pipe(child.stdin);
  child.stdout.pipe(socket);
  child.on('exit', () => socket.end());
  child.on('error', () => socket.destroy());
  socket.on('error', () => child.kill());
  socket.on('close', () => child.kill());
});
server.listen(Number(port), '127.0.0.1', () => process.stdout.write(`bridge 127.0.0.1:${port} -> ${container}:8080\n`));
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
