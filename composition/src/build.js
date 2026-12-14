'use strict';
// Builds a generated composition through OwlProgram's normal build (make in /owl of the toolchain
// image), for one target: an OWL platform (a .syx and its size report) or the web build. The image
// has no network, the build runs in a container made for this one build and removed after it.
//
// OwlProgram's libraries in an image are built for one OWL platform, so the image says which platform
// it builds. Files from an OwlProgram checkout may be put over the image's /owl first (`owlprogram`),
// for the changes an image published earlier does not have yet.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { boxErrors, formatBoxErrors } = require('./diagnostics');

// What a composition needs from OwlProgram, relative to its root. Files that do not exist in the
// checkout are skipped, so a newer OwlProgram with some of them gone still works.
const OVERLAY = [
  'Makefile', 'compile.mk', 'web.mk',
  'LibSource/Patch.h', 'LibSource/PatchControls.h', 'LibSource/MappedPatchControls.h', 'LibSource/CompositePatch.h',
  'LibSource/PatchParameter.cpp',
  'Source/Patch.cpp', 'Source/PatchProcessor.cpp', 'Source/PatchProcessor.h',
];

// Runs in a container (JOB and OWL are /job and /owl there) or, when the compiler runs inside the toolchain
// image, in a directory of its own (`local`).
const SCRIPT = `
JOB=\${JOB:-/job}
OWL=\${OWL:-/owl}
cd "$OWL" || exit 2
mkdir -p "$JOB/build/Source" "$JOB/build/web"
make -s PLATFORM="$MAKE_PLATFORM" BUILD="$JOB/build" PATCHSOURCE="$JOB/src" PATCHNAME="$PATCH_NAME" \\
  PATCHIN="$PATCH_IN" PATCHOUT="$PATCH_OUT" PATCHFILE="$HOST_FILE" PATCHCLASS="$HOST_CLASS" \\
  USE_PATCH_CONTROLS=1 CONFIG=Release $MAKE_TARGETS > "$JOB/make.log" 2>&1
echo "$?" > "$JOB/status"
if [ -f "$JOB/build/patch.elf" ]; then arm-none-eabi-size "$JOB/build/patch.elf" > "$JOB/size.txt" 2>&1; fi
grep PATCHRAM "$OWL/Source/$LD_SCRIPT" > "$JOB/ld.txt" 2>/dev/null
chown -R "$HOST_UID:$HOST_GID" "$JOB"
exit 0
`;

const TARGETS = { OWL2: 'sysex', OWL3: 'sysex', web: 'web' };

// `arm-none-eabi-size` output: a header line, then text, data, bss, dec, hex and the file.
function parseSize(out) {
  const line = out.split('\n').map((l) => l.trim().split(/\s+/)).find((f) => f.length >= 4 && /^\d+$/.test(f[0]));
  if (!line) return null;
  return { code: Number(line[0]), data: Number(line[1]), bss: Number(line[2]) };
}

// The length of the memory region the patch is linked into, from the linker script line
// `PATCHRAM (rwx) : ORIGIN = 0x2000c000, LENGTH = 144K`.
function parseRegionLength(ld) {
  const m = /LENGTH\s*=\s*(\d+)\s*([KM]?)/i.exec(ld);
  if (!m) return null;
  return Number(m[1]) * (m[2].toUpperCase() === 'K' ? 1024 : m[2].toUpperCase() === 'M' ? 1024 * 1024 : 1);
}

// A description of what a failed build log says: the image does not fit, or the compiler's own errors.
function explainFailure(log) {
  const overflow = /region [`'"]?(\w+)[`'"]? overflowed by (\d+) bytes/.exec(log);
  if (overflow) {
    return `the patch does not fit: memory region ${overflow[1]} is ${overflow[2]} bytes too small. ` +
      'Use fewer or smaller boxes, or boxes with less static data.';
  }
  const lines = log.split('\n').filter((l) => /error|undefined reference|Error \d/i.test(l));
  return `the build failed:\n${(lines.length ? lines : log.split('\n').slice(-30)).slice(0, 30).join('\n')}`;
}

function sizeReport(size, limit) {
  const image = size.code + size.data + size.bss;
  return { code: size.code, data: size.data, bss: size.bss, ram: image, ramLimit: limit, fits: limit === null || image <= limit };
}

function formatReport(platform, file, bytes, r) {
  const limit = r.ramLimit === null ? '' : ` of ${r.ramLimit}`;
  return `${platform}: ${file} ${bytes} bytes; RAM ${r.ram}${limit} bytes ` +
    `(code and constants ${r.code}, initialised data ${r.data}, zeroed data ${r.bss}); heap is allocated at run time and not counted`;
}

function docker(args, opts) {
  const r = spawnSync('docker', args, Object.assign({ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, opts));
  if (r.error) throw new Error(`could not run docker: ${r.error.message}`);
  return r;
}

// Builds one target. `generated` is generate()'s result. Returns { ok, error, files, report, log }.
//   target: 'OWL2', 'OWL3' or 'web'
//   image: the toolchain image for the platform (for 'web', any), makePlatform: its OWL platform
//   outDir: where the build's files and logs go; owlprogram: an OwlProgram checkout to overlay, or null
function build({ generated, name, target, image, makePlatform, outDir, owlprogram, timeoutS, local }) {
  if (!TARGETS[target]) throw new Error(`unknown target ${target} (OWL2, OWL3 or web)`);
  const dest = path.join(outDir, target);
  fs.rmSync(dest, { recursive: true, force: true });
  const env = {
    MAKE_PLATFORM: makePlatform, PATCH_NAME: name, PATCH_IN: generated.inputs, PATCH_OUT: generated.outputs,
    HOST_FILE: generated.hostFile, HOST_CLASS: generated.hostClass, MAKE_TARGETS: TARGETS[target],
    LD_SCRIPT: `${makePlatform.toLowerCase()}.ld`, HOST_UID: process.getuid(), HOST_GID: process.getgid(),
  };
  if (local) return buildLocal({ generated, target, dest, env, local, timeoutS });
  const job = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'composition-job-'));
  const container = `composition-${process.pid}-${target}-${Date.now().toString(36)}`;
  try {
    fs.mkdirSync(path.join(job, 'src'));
    fs.mkdirSync(path.join(job, 'build', 'Source'), { recursive: true });
    for (const f of generated.files) fs.writeFileSync(path.join(job, 'src', f.name), f.content);
    const create = docker(['create', '--name', container, '--network', 'none', '--memory', '4g', '--pids-limit', '1024']
      .concat(...Object.entries(env).map(([k, v]) => ['-e', `${k}=${v}`]), [image, 'sh', '-c', SCRIPT]));
    if (create.status !== 0) return { ok: false, error: `docker create failed: ${create.stderr.trim()}` };
    const copy = docker(['cp', `${job}/.`, `${container}:/job`]);
    if (copy.status !== 0) return { ok: false, error: `docker cp failed: ${copy.stderr.trim()}` };
    if (owlprogram) {
      for (const rel of OVERLAY) {
        if (!fs.existsSync(path.join(owlprogram, rel))) continue;
        const c = docker(['cp', path.join(owlprogram, rel), `${container}:/owl/${rel}`]);
        if (c.status !== 0) return { ok: false, error: `docker cp ${rel} failed: ${c.stderr.trim()}` };
      }
    }
    const run = docker(['start', '-a', container], { timeout: (timeoutS || 600) * 1000 });
    if (run.status !== 0) return { ok: false, error: `the build container failed (${run.status}): ${(run.stderr || '').trim()}` };
    fs.mkdirSync(dest, { recursive: true });
    const out = docker(['cp', `${container}:/job/.`, dest]);
    if (out.status !== 0) return { ok: false, error: `docker cp of the result failed: ${out.stderr.trim()}` };
    return collect({ dest, target, fileBoxes: generated.fileBoxes });
  } finally {
    docker(['rm', '-f', container]);
    fs.rmSync(job, { recursive: true, force: true });
  }
}

// The build, made by the toolchain this process runs in: `local` is { owlDir, env } (the OwlProgram tree, with
// CompositePatch.h and the other files a composition needs already in it, and the environment make needs).
function buildLocal({ generated, target, dest, env, local, timeoutS }) {
  fs.mkdirSync(path.join(dest, 'src'), { recursive: true });
  for (const f of generated.files) fs.writeFileSync(path.join(dest, 'src', f.name), f.content);
  const run = spawnSync('sh', ['-c', SCRIPT], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: (timeoutS || 600) * 1000, killSignal: 'SIGKILL',
    env: Object.assign({}, local.env || process.env, env, { JOB: dest, OWL: local.owlDir }),
  });
  if (run.error) return { ok: false, error: `the build did not finish: ${run.error.message}` };
  if (run.status !== 0) return { ok: false, error: `the build script failed (${run.status}): ${(run.stderr || '').trim()}` };
  return collect({ dest, target, fileBoxes: generated.fileBoxes });
}

// What a finished build directory holds (`fileBoxes`: which box each source file is from): its log, the file the target makes and, for an OWL platform, its size.
function collect({ dest, target, fileBoxes }) {
  const read = (n) => (fs.existsSync(path.join(dest, n)) ? fs.readFileSync(path.join(dest, n), 'utf8') : '');
  const log = read('make.log');
  const result = { log, dir: dest, files: [] };
  if (read('status').trim() !== '0') {
    // Errors in a box's own source are given by box, without the rest of the log; any other failure as it is.
    const boxes = boxErrors(log, fileBoxes || {});
    const error = boxes.length ? formatBoxErrors(boxes) : explainFailure(log);
    return Object.assign(result, { ok: false, error, boxErrors: boxes });
  }
  const file = target === 'web' ? 'build/web/patch.js' : 'build/patch.syx';
  if (!fs.existsSync(path.join(dest, file))) return Object.assign(result, { ok: false, error: `the build made no ${file}:\n${log}` });
  result.files = [file];
  result.bytes = fs.statSync(path.join(dest, file)).size;
  if (target !== 'web') {
    const size = parseSize(read('size.txt'));
    if (!size) return Object.assign(result, { ok: false, error: 'no size report from the build' });
    const r = sizeReport(size, parseRegionLength(read('ld.txt')));
    result.size = r;
    result.summary = formatReport(target, 'patch.syx', result.bytes, r);
    if (!r.fits) {
      return Object.assign(result, { ok: false, error: `the patch does not fit: it needs ${r.ram} bytes of RAM and ${target} has ${r.ramLimit}` });
    }
  } else {
    result.summary = `web: patch.js ${result.bytes} bytes`;
  }
  return Object.assign(result, { ok: true });
}

module.exports = { build, docker, parseSize, parseRegionLength, explainFailure, sizeReport, formatReport, OVERLAY, TARGETS };
