'use strict';
// A composition: a descriptor and the sources of its boxes in, one patch out. The composition compiler
// (composition/bin/compose.js) does the work; this file checks the request, lays the sources out as it
// wants them and runs it with the toolchain of this image (compose.js --local).
//
// OwlProgram's build files a composition needs (the host patch, per-box controls) are not in the published
// image, so each job builds in its own copy of /owl with the files of OVERLAY_DIR laid over it; the image's
// own /owl, which every other compilation type builds in, is not touched.
//
//   { name, compilationType: "composition", descriptor, boxes: { <box id>: { main, files: [{ name, content }] } },
//     targets: ["sysex", "web"], platform }

const fs = require('fs');
const path = require('path');

const names = require('./names');
const { run } = require('./run');

const MAX_BOXES = 32;
const BOX_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const CPP = ['h', 'hh', 'hpp', 'c', 'cc', 'cpp'];
const FAUST = ['dsp', 'lib'];
// Sources of the languages that cannot be composed are taken too, so the composition compiler can refuse the
// box with its reason (composition/docs/languages.md) instead of this service refusing the file.
const OTHER = ['pd', 'gendsp', 'genexpr', 'maxpat', 'maxproj', 'soul', 'soulpatch'];
const TARGETS = ['sysex', 'web'];

function bad(RequestError, message) {
  return new RequestError(400, message);
}

// The job of a body whose compilationType is "composition".
function parse(body, cfg, RequestError) {
  const fail = message => bad(RequestError, message);
  if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 255) {
    throw fail('name must be 1 to 255 characters');
  }
  if (!body.descriptor || typeof body.descriptor !== 'object' || Array.isArray(body.descriptor)) {
    throw fail('descriptor must be an object');
  }
  if (!body.boxes || typeof body.boxes !== 'object' || Array.isArray(body.boxes)) {
    throw fail('boxes must be an object with the sources of each box');
  }
  const ids = Object.keys(body.boxes);
  if (ids.length < 1 || ids.length > MAX_BOXES) throw fail('boxes must have 1 to ' + MAX_BOXES + ' entries');
  const boxes = {};
  let total = 0;
  ids.forEach(id => {
    const what = 'boxes.' + id;
    if (!BOX_ID.test(id)) throw fail('"' + id + '" is not a box id');
    const box = body.boxes[id];
    if (!box || typeof box !== 'object' || !Array.isArray(box.files) || box.files.length < 1) {
      throw fail(what + ' must be { main, files } with at least one file');
    }
    if (box.files.length > cfg.maxFiles) throw fail(what + ': at most ' + cfg.maxFiles + ' files');
    const seen = {};
    const files = box.files.map((f, i) => {
      const at = what + '.files[' + i + ']';
      if (!f || typeof f !== 'object' || !names.isSafeFileName(f.name)) throw fail(at + '.name is not an allowed file name');
      const ext = names.extension(f.name);
      if (CPP.concat(FAUST, OTHER).indexOf(ext) === -1) {
        throw fail(at + '.name: extension "' + ext + '" is not one of ' + CPP.concat(FAUST, OTHER).join(', '));
      }
      if (seen[f.name.toLowerCase()]) throw fail(at + '.name repeats ' + f.name);
      seen[f.name.toLowerCase()] = true;
      if (typeof f.content !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.content)) throw fail(at + '.content must be base64');
      const content = Buffer.from(f.content, 'base64');
      if (content.length > cfg.maxFileBytes) {
        throw new RequestError(413, at + ' is ' + content.length + ' bytes; the limit is ' + cfg.maxFileBytes);
      }
      total += content.length;
      return { name: f.name, content };
    });
    if (typeof box.main !== 'string' || !files.some(f => f.name === box.main)) throw fail(what + '.main must name one of its files');
    boxes[id] = { main: box.main, files };
  });
  if (total > cfg.maxBodyBytes) throw new RequestError(413, 'the sources are over ' + cfg.maxBodyBytes + ' bytes');
  const want = body.targets === undefined ? TARGETS : body.targets;
  if (!Array.isArray(want) || want.length < 1 || want.some(t => TARGETS.indexOf(t) === -1)) {
    throw fail('targets must be a list of ' + TARGETS.join(', ') + ' for composition');
  }
  return {
    name: body.name.trim(),
    compilationType: 'composition',
    descriptor: body.descriptor,
    boxes,
    targets: TARGETS.filter(t => want.indexOf(t) !== -1),
  };
}

async function exec(cmd, args, cfg, env, timeoutMs) {
  return run(cmd, args, { cwd: '/', env, timeoutMs, maxLogBytes: cfg.maxLogBytes });
}

// One compile. `makeEnv` is compile.js's. Returns the same answer shape as a make-based compile.
async function compileComposition(job, cfg, dirs, makeEnv) {
  const started = Date.now();
  const deadline = started + cfg.timeoutS * 1000;
  const remaining = () => Math.max(1000, deadline - Date.now());
  const env = makeEnv(cfg, dirs.tmp);
  const result = {
    success: false, message: '', status: 200, stdout: '', stderr: '', outputs: {},
    compiler: { platform: cfg.platform, image: cfg.image, commit: cfg.commit }, durationMs: 0,
  };
  const failed = (message, stderr) => {
    result.message = message;
    result.stderr += stderr;
    return result;
  };

  const owl = path.join(dirs.root, 'owl');
  const copy = await exec('cp', ['-a', cfg.owlDir, owl], cfg, env, remaining());
  if (copy.code !== 0) return failed('Compilation failed.', 'ERROR: could not prepare the toolchain: ' + copy.stderr);
  if (fs.existsSync(cfg.overlayDir)) {
    const lay = await exec('cp', ['-a', cfg.overlayDir + '/.', owl], cfg, env, remaining());
    if (lay.code !== 0) return failed('Compilation failed.', 'ERROR: could not prepare the toolchain: ' + lay.stderr);
  }

  const boxDir = path.join(dirs.root, 'boxes');
  const args = ['build', path.join(dirs.root, 'descriptor.json'), '--out', path.join(dirs.root, 'out'),
    '--name', names.makeName(job.name), '--local', owl, '--platform', cfg.platform,
    '--timeout', String(Math.max(1, Math.floor(remaining() / 1000)))];
  await fs.promises.writeFile(path.join(dirs.root, 'descriptor.json'), JSON.stringify(job.descriptor), { flag: 'wx', mode: 0o600 });
  for (const id of Object.keys(job.boxes)) {
    const dir = path.join(boxDir, id);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    for (const f of job.boxes[id].files) await fs.promises.writeFile(path.join(dir, f.name), f.content, { flag: 'wx', mode: 0o600 });
    args.push('--box', id + '=' + path.join(dir, job.boxes[id].main));
  }
  args.push('--target', job.targets.map(t => (t === 'web' ? 'web' : cfg.platform)).join(','));

  const r = await exec(process.execPath, [path.join(cfg.compositionDir, 'bin', 'compose.js')].concat(args), cfg, env, remaining());
  result.stdout = r.stdout;
  result.stderr = r.stderr;
  if (r.timedOut) return failed('Compilation timed out after ' + cfg.timeoutS + ' s.', 'ERROR: Patch build timed out!\n');
  if (r.code !== 0) {
    // Errors in the boxes' own sources, by box (composition/bin/compose.js), when that is what failed.
    try {
      const boxErrors = JSON.parse(await fs.promises.readFile(path.join(dirs.root, 'out', 'box-errors.json'), 'utf8'));
      if (Array.isArray(boxErrors) && boxErrors.length) result.boxErrors = boxErrors;
    } catch (e) { /* none: the failure is not in a box's source */ }
    return failed('Compilation failed.', 'ERROR: Patch build failed (compose exit code ' + r.code + ').\n');
  }
  const files = { sysex: path.join('build', cfg.platform, 'build', 'patch.syx'), web: path.join('build', 'web', 'build', 'web', 'patch.js') };
  const missing = [];
  for (const t of job.targets) {
    try {
      const content = await fs.promises.readFile(path.join(dirs.root, 'out', files[t]));
      result.outputs[t] = { name: path.basename(files[t]), size: content.length, content: content.toString('base64') };
    } catch (e) {
      missing.push(files[t]);
    }
  }
  if (missing.length) return failed('Compilation failed.', 'ERROR: the build did not produce ' + missing.join(', ') + '.\n');
  result.success = true;
  result.message = 'Compilation succeeded.';
  result.durationMs = Date.now() - started;
  return result;
}

module.exports = { parse, compileComposition };
