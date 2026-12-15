'use strict';
// The Heavy C export: what the live site's compile-heavy.sh produced for a Pure Data patch. hvcc
// writes one directory per generator under the output directory (c/ holds HvHeavy.cpp, the
// library and the patch's own Heavy_<name>.cpp); the export is a zip of them all. hvcc always
// exits 0, so success is the presence of c/HvHeavy.cpp, as in compile-heavy.sh.

const fs = require('fs');
const path = require('path');

const { run } = require('./run');
const { heavyName, baseName } = require('./names');

// The generators compile-heavy.sh asked for that the image's hvcc still has. OwlProgram v24.1 and v24.2 ship
// Wasted Audio's hvcc 0.17 (Python 3, the `hvcc` command), which dropped `bela`, `fabric` and `vst2`;
// the older images had Enzien's hvcc.py under Tools/hvcc, run with python2.7.
const GENERATORS = ['c', 'unity', 'wwise', 'pdext'];

// Runs hvcc and zips its output to `zipFile`. Returns { ok, stdout, stderr, timedOut }.
async function exportHeavy(job, dirs, outDir, zipFile, cfg, env, timeoutMs) {
  const main = path.join(dirs.src, job.main);
  await fs.promises.mkdir(outDir, { mode: 0o700 });
  const opts = { cwd: cfg.owlDir, env, timeoutMs, maxLogBytes: cfg.maxLogBytes };
  const started = Date.now();
  const r = await run(cfg.hvcc, [main, '-g'].concat(GENERATORS,
    ['-n', heavyName(job.name || baseName(job.main)), '-p', dirs.src, '-o', outDir]), opts);
  if (r.timedOut) return { ok: false, timedOut: true, stdout: r.stdout, stderr: r.stderr };
  const hasMain = fs.existsSync(path.join(outDir, 'c', 'HvHeavy.cpp'));
  if (!hasMain) {
    return { ok: false, stdout: r.stdout, stderr: r.stderr + 'ERROR: Heavy compilation failed (no c/HvHeavy.cpp).\n' };
  }
  const left = Math.max(1000, timeoutMs - (Date.now() - started));
  const z = await run(cfg.python3, [path.join(__dirname, 'zipdir.py'), zipFile, outDir],
    { cwd: outDir, env, timeoutMs: left, maxLogBytes: cfg.maxLogBytes });
  if (z.code !== 0) return { ok: false, stdout: r.stdout, stderr: r.stderr + z.stderr + 'ERROR: could not zip the Heavy export.\n' };
  return { ok: true, stdout: r.stdout, stderr: r.stderr };
}

module.exports = { exportHeavy, GENERATORS };
