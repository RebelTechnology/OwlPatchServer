'use strict';
// Runs one command (an argument array, never a shell) with a time-out, collecting its output.
// The child gets its own process group, so a time-out kills make and everything it started.

const { spawn } = require('child_process');

function capped(max) {
  const chunks = [];
  let size = 0;
  let dropped = 0;
  return {
    add(buf) {
      if (size >= max) { dropped += buf.length; return; }
      const take = buf.slice(0, max - size);
      chunks.push(take);
      size += take.length;
      dropped += buf.length - take.length;
    },
    text() {
      const s = Buffer.concat(chunks).toString('utf8');
      return dropped ? s + '\n[' + dropped + ' more bytes not shown]\n' : s;
    },
  };
}

// Resolves { code, signal, timedOut, stdout, stderr }; never rejects for a failing command.
function run(cmd, args, opts) {
  return new Promise(resolve => {
    const out = capped(opts.maxLogBytes);
    const err = capped(opts.maxLogBytes);
    let timedOut = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: null, signal: null, timedOut, stdout: '', stderr: String(e.message) + '\n' });
      return;
    }
    const kill = sig => { try { process.kill(-child.pid, sig); } catch (e) { /* already gone */ } };
    const timer = setTimeout(() => {
      timedOut = true;
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 5000).unref();
    }, opts.timeoutMs);
    child.stdout.on('data', b => out.add(b));
    child.stderr.on('data', b => err.add(b));
    let done = false;
    const finish = (code, signal) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.pid) kill('SIGKILL'); // anything make left behind in its group
      resolve({ code, signal, timedOut, stdout: out.text(), stderr: err.text() });
    };
    child.on('error', e => {
      err.add(Buffer.from(String(e.message) + '\n'));
      if (!child.pid) finish(null, null); // it never started
    });
    child.on('close', finish);
  });
}

module.exports = { run };
