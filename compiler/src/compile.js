'use strict';
// One compile: a fresh job directory (src/ for the sources, build/ for make's BUILD), make in the
// OwlProgram tree, then the outputs read back and the directory removed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { makeArgs } = require('./request');
const { metadataH } = require('./metadata');
const { targets } = require('./types');
const { run } = require('./run');

// The environment make sees: nothing from the request, nothing from the service's own environment
// beyond what the toolchain needs.
function makeEnv(cfg, home) {
  const keep = ['PATH', 'EMSDK', 'ARMGCC', 'EM_CONFIG', 'EM_CACHE', 'EM_FROZEN_CACHE', 'LANG', 'LC_ALL'];
  const env = {};
  keep.forEach(k => { if (process.env[k] !== undefined) env[k] = process.env[k]; });
  env.HOME = home;
  env.TMPDIR = home;
  env.EMCC_TEMP_DIR = home; // emscripten's scratch; its config points at a root-owned directory
  return env;
}

async function rmrf(dir) {
  await fs.promises.rmdir(dir, { recursive: true }).catch(() => {});
}

async function compile(job, cfg) {
  const id = crypto.randomBytes(12).toString('hex');
  const root = path.join(cfg.jobsDir, id);
  const dirs = { src: path.join(root, 'src'), build: path.join(root, 'build'), tmp: path.join(root, 'tmp') };
  const started = Date.now();
  try {
    await fs.promises.mkdir(path.join(dirs.build, 'Source'), { recursive: true, mode: 0o700 });
    await fs.promises.mkdir(dirs.src, { mode: 0o700 });
    await fs.promises.mkdir(dirs.tmp, { mode: 0o700 });
    for (const f of job.files) {
      // request.js only lets through plain file names; 'wx' refuses to follow or overwrite anything.
      await fs.promises.writeFile(path.join(dirs.src, f.name), f.content, { flag: 'wx', mode: 0o600 });
    }
    await fs.promises.writeFile(path.join(dirs.build, 'Source', 'metadata.h'), metadataH(job), { flag: 'wx' });

    const args = makeArgs(job, dirs, cfg);
    const r = await run(cfg.make, args, {
      cwd: cfg.owlDir,
      env: makeEnv(cfg, dirs.tmp),
      timeoutMs: cfg.timeoutS * 1000,
      maxLogBytes: cfg.maxLogBytes,
    });

    const result = {
      success: false,
      message: '',
      status: 200, // a failed compile is still a successful call (the SPA reads `success`)
      stdout: r.stdout,
      stderr: r.stderr,
      outputs: {},
      durationMs: 0,
    };
    if (r.timedOut) {
      result.message = 'Compilation timed out after ' + cfg.timeoutS + ' s.';
      result.stderr += 'ERROR: Patch build timed out!\n';
    } else if (r.code !== 0) {
      result.message = 'Compilation failed.';
      result.stderr += 'ERROR: Patch build failed (make exit code ' + r.code + (r.signal ? ', ' + r.signal : '') + ').\n';
    } else {
      const missing = [];
      for (const t of job.targets) {
        const file = path.join(dirs.build, targets[t].file);
        try {
          const content = await fs.promises.readFile(file);
          result.outputs[t] = { name: path.basename(file), size: content.length, content: content.toString('base64') };
        } catch (e) {
          missing.push(targets[t].file);
        }
      }
      if (missing.length) {
        result.message = 'Compilation failed.';
        result.stderr += 'ERROR: make succeeded but did not produce ' + missing.join(', ') + '.\n';
      } else {
        result.success = true;
        result.message = 'Compilation succeeded.';
      }
    }
    result.durationMs = Date.now() - started;
    return result;
  } finally {
    if (!cfg.keepJobs) await rmrf(root);
  }
}

module.exports = { compile, makeEnv };
