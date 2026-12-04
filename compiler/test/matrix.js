'use strict';
// The compile matrix, driven by compile-matrix.sh against the running compiler
// container. Host Node 20.
//
//   node matrix.js CONTAINER OUTDIR [A|B|C|AC|...] [ID ...]
//
// CONTAINER has compiler/test mounted at /check and OUTDIR/req at /req. Requests go in through
// `docker exec ... node /check/post.js`, so the container needs no network and no published port.
//
// Matrix A: one known-good patch per compilation type (cpp, faust, pd, heavy, gen, soul,
// maximilian) and a multi-file C++ patch. Every compile must succeed and the outputs must be
// valid: the .syx well-formed (syx.js), the .min.js loading, starting, showing its parameters and
// making finite, non-silent audio (webjs.js), the Heavy export holding c/HvHeavy.cpp.
//
// Matrix B: real library patches from GitHub (fixtures/B/), validated as A; the ones that cannot
// build for a reason of their own are listed as excluded and must still fail that way.
//
// Matrix C: failures. A syntax error, a missing source, a bad extension, a file over 256 kB, a
// third concurrent compile, a time-out, and names with shell and C metacharacters.
//
// Exit status 0 when everything passed; each failure is printed with its reason.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');

const syx = require('./syx');
const webjs = require('./webjs');
const { makeName } = require('../src/names');
const { loadB } = require('./matrix-b');

const FX = path.join(__dirname, 'fixtures');
const [container, outDir, partArg, ...only] = process.argv.slice(2);
const part = partArg || 'AC';
if (!container || !outDir) {
  console.error('usage: node matrix.js CONTAINER OUTDIR [A|B|C|AC|...] [ID ...]');
  process.exit(2);
}
fs.mkdirSync(path.join(outDir, 'req'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'out'), { recursive: true });

const b64 = b => Buffer.from(b).toString('base64');
const fixture = (dir, name) => ({ name, content: b64(fs.readFileSync(path.join(FX, dir, name))) });
const fileOf = (name, text) => ({ name, content: b64(text) });
const fparam = (id, name) => ({ id, name, io: 'input', type: 'float' });

// ---- talking to the container

function exec(args, opts) {
  return new Promise(resolve => {
    execFile('docker', ['exec'].concat(args), Object.assign({ maxBuffer: 256 * 1024 * 1024 }, opts),
      (err, stdout, stderr) => resolve({ code: err ? (err.code || 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

// POST /compile with `req`; resolves { status, body (parsed or null), ms }. `env` adds docker exec -e.
async function post(id, req, env) {
  const file = path.join(outDir, 'req', id + '.json');
  fs.writeFileSync(file, typeof req === 'string' ? req : JSON.stringify(req));
  const t0 = Date.now();
  const args = [];
  Object.keys(env || {}).forEach(k => args.push('-e', k + '=' + env[k]));
  const r = await exec(args.concat([container, 'node', '/check/post.js', 'compile', '/req/' + id + '.json']));
  if (r.code !== 0) throw new Error('POST /compile (' + id + ') did not complete: ' + r.stderr.trim());
  const nl = r.stdout.indexOf('\n');
  const status = parseInt(r.stdout.slice(0, nl).replace('HTTP ', ''), 10);
  let body = null;
  try { body = JSON.parse(r.stdout.slice(nl + 1)); } catch (e) { /* not JSON */ }
  return { status, body, ms: Date.now() - t0 };
}

// ---- output checks

function listZip(buf) {
  // The central directory: end record, then one entry per file.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file (no end record)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    entries[name] = { method, csize, size, local };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntry(buf, e) {
  const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
  const raw = buf.slice(start, start + e.csize);
  return e.method === 0 ? raw : zlib.inflateRawSync(raw);
}

function outputFile(out, id, key) {
  const o = out[key];
  if (!o || typeof o.content !== 'string') throw new Error('no ' + key + ' output');
  const buf = Buffer.from(o.content, 'base64');
  if (buf.length !== o.size) throw new Error(key + ' output is ' + buf.length + ' bytes, the answer says ' + o.size);
  const file = path.join(outDir, 'out', id + '-' + o.name);
  fs.writeFileSync(file, buf);
  return { buf, file };
}

// The device's program name: the `.string` OwlProgram's startup file puts in the binary, and the
// name registered with the patch. Returns whether `name` is in the binary at all.
function inBinary(data, text) {
  return data.indexOf(Buffer.from(text, 'utf8')) !== -1;
}

// Validates an answer for a case of matrix A. Returns a one-line summary or throws.
async function validate(c, res) {
  if (res.status !== 200) throw new Error('HTTP ' + res.status + ': ' + JSON.stringify(res.body).slice(0, 300));
  const r = res.body;
  if (!r || r.success !== true) {
    // The whole answer, for reading the compiler's output in full.
    fs.writeFileSync(path.join(outDir, 'out', c.id + '-answer.json'), JSON.stringify(r, null, 1));
    throw new Error('success is not true: ' + (r && r.message) + '\n' + ((r && (r.stdout + r.stderr)) || '').slice(-1500));
  }
  const targets = c.targets || ['sysex', 'web'];
  const missing = targets.filter(t => !r.outputs[t]);
  if (missing.length) throw new Error('no ' + missing.join(', ') + ' output');
  const bits = [];
  if (r.outputs.sysex) {
    const { buf } = outputFile(r.outputs, c.id, 'sysex');
    const s = syx.check(buf);
    if (s.size < (c.minBinary || 4096)) throw new Error('the binary is only ' + s.size + ' bytes');
    bits.push('syx ' + s.size + ' B/' + s.messages + ' msgs');
  }
  if (r.outputs.web) {
    const { buf } = outputFile(r.outputs, c.id, 'web');
    const w = await webjs.check(buf.toString('utf8'), makeName(c.name), c.paramNames || [], c.web);
    bits.push('web "' + w.name + '" peak ' + w.peak.toFixed(2) + ' params [' + w.parameterNames.join(', ') + ']');
  }
  if (r.outputs.heavy) {
    const { buf } = outputFile(r.outputs, c.id, 'heavy');
    const entries = listZip(buf);
    const main = entries['c/HvHeavy.cpp'];
    if (!main || main.size < 100) throw new Error('the Heavy zip has no c/HvHeavy.cpp (' + Object.keys(entries).length + ' entries)');
    if (!/Hv/.test(readZipEntry(buf, main).toString('utf8'))) throw new Error('c/HvHeavy.cpp in the zip is not Heavy source');
    bits.push('zip ' + Object.keys(entries).length + ' files, c/HvHeavy.cpp ' + main.size + ' B');
  }
  return bits.join('; ') + ' in ' + (r.durationMs / 1000).toFixed(1) + ' s';
}

// ---- matrix A

const heavyFiles = [fixture('Heavy', 'HeavyTest.pd')];
const A = [
  { id: 'A-cpp', type: 'cpp', name: 'CppTest', files: [fixture('Cpp', 'CppTestPatch.hpp')],
    parameters: [fparam(0, 'Gain')], paramNames: ['Gain'] },
  // The main file is not the first file.
  { id: 'A-cpp-multifile', type: 'cpp', name: 'Gain', main: 'GainPatch.hpp',
    files: [fixture('Gain', 'GainCurve.h'), fixture('Gain', 'GainPatch.hpp')],
    parameters: [fparam(0, 'Gain')], paramNames: ['Gain'] },
  { id: 'A-faust', type: 'faust', name: 'FaustTest', files: [fixture('Faust', 'FaustTest.dsp')],
    web: { buttons: [4] } },
  { id: 'A-pd', type: 'pd', name: 'HeavyPd', files: heavyFiles, targets: ['sysex', 'web', 'heavy'] },
  { id: 'A-heavy', type: 'heavy', name: 'HeavyTest', files: heavyFiles, targets: ['sysex', 'web', 'heavy'] },
  { id: 'A-gen', type: 'gen', name: 'MIDItestMinMax', main: 'MIDItestMinMax.gendsp',
    files: ['MIDItestMinMax.gendsp', 'MIDItestMinMax.h', 'MIDItestMinMax.cpp'].map(n => fixture('Gen', n)) },
  { id: 'A-soul', type: 'soul', name: 'SineSynth', files: [fixture('Soul', 'SineSynth.soul')],
    web: { midi: [[0x90, 60, 100]] } },
  { id: 'A-maximilian', type: 'maximilian', name: 'MaxiSine', files: [fixture('Maximilian', 'MaxiSine.cpp')],
    parameters: [fparam(0, 'Frequency')], paramNames: ['Frequency'] },
];

// ---- matrix B

// Real library patches, fetched once from the GitHub repositories the library links to
// (fixtures/B/README.md says where each comes from; matrix-b.js reads the table). A patch with
// `exclude` cannot build for a reason of its own: it is still compiled and must still fail the way
// the table says (so a fix elsewhere shows up), and is reported as excluded.
async function runB() {
  for (const c of loadB().cases) {
    if (!want(c.id)) continue;
    await guard(c.id, async () => {
      const res = await post(c.id, c.req);
      const size = ' (' + c.req.files.length + ' files, ' + (c.bytes / 1024).toFixed(1) + ' kB)';
      // A patch that only fails because of a bug in the pinned image (`imageBug`, same fields as `exclude`):
      // it must still fail that way, so the case shows up when a fixed image is pinned.
      if (c.imageBug) {
        expectFail(res, new RegExp(c.imageBug.error), JSON.stringify(c.imageBug.error));
        return 'IMAGE BUG, fails as recorded: ' + c.imageBug.reason + size;
      }
      if (c.exclude && c.exclude.stage === 'web') {
        // It compiles; the web build must still fail the way the table says.
        try {
          await validate(c, res);
        } catch (e) {
          if (!new RegExp(c.exclude.error).test(e.message)) throw e;
          return 'excluded, the web build fails as recorded: ' + c.exclude.reason + size;
        }
        throw new Error('excluded as failing in the web build, but it passed: drop the exclusion');
      }
      if (c.exclude) {
        expectFail(res, new RegExp(c.exclude.error), JSON.stringify(c.exclude.error));
        return 'excluded, fails as recorded: ' + c.exclude.reason + size;
      }
      let text = await validate(c, res);
      // Where a name is not plain ASCII word characters: which name reaches the device?
      if (makeName(c.name) !== c.name && res.body.outputs.sysex) {
        const data = syx.check(fs.readFileSync(path.join(outDir, 'out', c.id + '-' + res.body.outputs.sysex.name))).data;
        text += '; device name ' + (inBinary(data, makeName(c.name).slice(0, 23)) ? JSON.stringify(makeName(c.name).slice(0, 23)) : 'not found') +
          (inBinary(data, c.name) ? ', real name in the binary too' : '');
      }
      return text + size;
    });
  }
}

// ---- matrix C

const gainFiles = () => [fixture('Gain', 'GainPatch.hpp'), fixture('Gain', 'GainCurve.h')];
const gainBase = extra => Object.assign({ name: 'Gain', compilationType: 'cpp', inputs: 2, outputs: 2,
  parameters: [fparam(0, 'Gain')], files: gainFiles() }, extra);

// Names that must not break out of make, the shell or C. All of them compile (they only appear
// in make as underscores and in metadata.h as an escaped string) or are refused with 400.
const HOSTILE_NAMES = [
  { id: 'C-name-quote', name: 'a"b\'c\\d' },
  { id: 'C-name-subst', name: 'x$(touch /tmp/pwn-subst)y' },
  { id: 'C-name-semi', name: 'x; touch /tmp/pwn-semi; y' },
  { id: 'C-name-backtick', name: 'x`touch /tmp/pwn-tick`y' },
  { id: 'C-name-newline', name: 'line one\nline two\n#error injected' },
  { id: 'C-name-comment', name: 'x*/ int injected = ; /* y // z' },
  { id: 'C-name-all', name: 'Q"$(touch /tmp/pwn-all);`touch /tmp/pwn-all2`\n*/é ü 日本' },
];
const HOSTILE_FILES = ['../x.hpp', '..', 'a/b.hpp', '/etc/passwd', '.hpp', '-x.hpp', 'a b.hpp', '$(id).hpp', 'a;b.hpp',
  'a`id`.hpp', 'a"b.hpp', 'a\nb.hpp', 'a*.hpp', 'a\\b.hpp', 'a..b.hpp', 'a\u0000b.hpp', ''];

const results = [];
function record(id, ok, text) {
  results.push({ id, ok });
  console.log((ok ? 'ok    ' : 'FAIL  ') + id + (text ? ': ' + text : ''));
}
async function guard(id, fn) {
  try {
    record(id, true, await fn());
  } catch (e) {
    record(id, false, e.message);
  }
}
const want = id => only.length === 0 || only.indexOf(id) !== -1;
const expectStatus = (res, status) => {
  if (res.status !== status) throw new Error('HTTP ' + res.status + ', expected ' + status + ': ' + JSON.stringify(res.body).slice(0, 300));
};
const expectFail = (res, re, what) => {
  expectStatus(res, 200);
  const b = res.body;
  if (b.success !== false) throw new Error('success is ' + b.success + ', expected false');
  if (Object.keys(b.outputs || {}).length) throw new Error('outputs for a failed compile');
  if (!re.test(b.stdout + b.stderr)) throw new Error('the compiler output has no ' + what + ':\n' + (b.stdout + b.stderr).slice(-800));
  return b;
};

async function runA() {
  for (const c of A) {
    if (!want(c.id)) continue;
    const req = { name: c.name, compilationType: c.type, inputs: 2, outputs: 2, parameters: c.parameters || [],
      files: c.files };
    if (c.main) req.main = c.main;
    if (c.targets) req.targets = c.targets;
    await guard(c.id, async () => validate(c, await post(c.id, req)));
  }
}

async function runC(timeoutRun) {
  const brokenSource = fs.readFileSync(path.join(FX, 'Gain', 'GainPatch.hpp'), 'utf8').replace('public:', 'public: int x = ;');
  if (want('C-syntax-error')) {
    await guard('C-syntax-error', async () => {
      const res = await post('C-syntax-error', gainBase({ files: [fileOf('GainPatch.hpp', brokenSource), fixture('Gain', 'GainCurve.h')] }));
      expectFail(res, /GainPatch\.hpp:\d+:\d+: error/, 'compiler error');
      return 'HTTP 200, success:false, compiler error in stderr';
    });
  }
  if (want('C-syntax-error-faust')) {
    await guard('C-syntax-error-faust', async () => {
      const res = await post('C-syntax-error-faust', { name: 'Bad', compilationType: 'faust',
        files: [fileOf('Bad.dsp', 'process = ;;; nonsense(')] });
      expectFail(res, /rror|ERROR/, 'error');
      return 'HTTP 200, success:false';
    });
  }
  if (want('C-syntax-error-pd')) {
    await guard('C-syntax-error-pd', async () => {
      const res = await post('C-syntax-error-pd', { name: 'Bad', compilationType: 'pd',
        files: [fileOf('Bad.pd', '#N canvas 0 0 100 100 10;\n#X obj 1 1 nonexistent_object~;\n#X connect 9 0 8 0;\n')] });
      expectFail(res, /rror|ERROR/, 'error');
      return 'HTTP 200, success:false';
    });
  }
  if (want('C-missing-include')) {
    await guard('C-missing-include', async () => {
      // The main file includes a header that was not sent.
      const res = await post('C-missing-include', gainBase({ files: [fixture('Gain', 'GainPatch.hpp')] }));
      expectFail(res, /GainCurve\.h/, 'missing header');
      return 'HTTP 200, success:false, names the missing header';
    });
  }
  if (want('C-missing-source')) {
    await guard('C-missing-source', async () => {
      expectStatus(await post('C-no-files', gainBase({ files: [] })), 400);
      expectStatus(await post('C-no-files2', { name: 'Gain' }), 400);
      expectStatus(await post('C-main-missing', gainBase({ main: 'Nowhere.hpp' })), 400);
      expectStatus(await post('C-empty-main', gainBase({ files: [fileOf('GainPatch.hpp', '')], main: '' })), 400);
      return 'no files, no files field, main not among the files: 400';
    });
  }
  if (want('C-bad-extension')) {
    await guard('C-bad-extension', async () => {
      for (const n of ['Gain.php', 'Gain.sh', 'Gain.exe', 'Gain', 'Gain.hpp.php']) {
        expectStatus(await post('C-ext', gainBase({ files: [fileOf(n, 'x')] })), 400);
      }
      expectStatus(await post('C-ext-type', gainBase({ files: [fileOf('Gain.dsp', 'x')] })), 400); // faust source, cpp type
      expectStatus(await post('C-type', gainBase({ compilationType: 'cobol' })), 400);
      return 'extensions outside the type: 400';
    });
  }
  if (want('C-too-big')) {
    await guard('C-too-big', async () => {
      const big = Buffer.alloc(256 * 1024 + 1, 0x20);
      const res = await post('C-too-big', gainBase({ files: [{ name: 'GainPatch.hpp', content: big.toString('base64') }] }));
      expectStatus(res, 413);
      const ok = Buffer.alloc(256 * 1024, 0x20); // exactly the limit is accepted (and fails to compile)
      const res2 = await post('C-limit', gainBase({ files: [{ name: 'GainPatch.hpp', content: ok.toString('base64') }] }));
      if (res2.status === 413 || res2.status === 400) throw new Error('a file of exactly 256 kB was refused: ' + res2.status);
      return '256 kB + 1 byte: 413; 256 kB: accepted';
    });
  }
  if (want('C-concurrency')) {
    await guard('C-concurrency', async () => {
      fs.writeFileSync(path.join(outDir, 'req', 'C-busy.json'), JSON.stringify(gainBase({ targets: ['sysex', 'web'] })));
      const r = await exec([container, 'node', '/check/post.js', 'busy', '/req/C-busy.json']);
      if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim());
      return r.stdout.trim();
    });
  }
  if (want('C-hostile-file-names')) {
    await guard('C-hostile-file-names', async () => {
      let n = 0;
      for (const name of HOSTILE_FILES) {
        const res = await post('C-file-' + n++, gainBase({ files: [fileOf(name, 'class X {};')], main: name }));
        expectStatus(res, 400);
      }
      // A hostile name for a second file next to a good main file is refused too.
      expectStatus(await post('C-file-second', gainBase({ files: [fixture('Gain', 'GainPatch.hpp'), fileOf('../../tmp/pwn-file.h', 'x')] })), 400);
      return HOSTILE_FILES.length + 1 + ' unsafe file names: 400';
    });
  }
  if (want('C-hostile-patch-names')) {
    await guard('C-hostile-patch-names', async () => {
      const bits = [];
      for (const h of HOSTILE_NAMES) {
        const params = [fparam(0, h.name), { id: 80, name: h.name, io: 'input', type: 'bool' }];
        const res = await post(h.id, gainBase({ name: h.name, parameters: params }));
        expectStatus(res, 200);
        if (res.body.success !== true) throw new Error(JSON.stringify(h.name) + ' did not compile:\n' + (res.body.stdout + res.body.stderr).slice(-1000));
        const { buf } = outputFile(res.body.outputs, h.id, 'sysex');
        syx.check(buf);
        const web = outputFile(res.body.outputs, h.id, 'web');
        const w = await webjs.check(web.buf.toString('utf8'), makeName(h.name), [], {});
        bits.push(h.id.slice(7));
      }
      const c = await exec([container, 'sh', '-c', 'ls /tmp/pwn-* /owl/pwn-* /jobs/pwn-* 2>&1 | grep -v "No such file" ; true']);
      if (c.stdout.trim()) throw new Error('commands in a name ran: ' + c.stdout.trim());
      return bits.join(', ') + ': compiled, nothing executed';
    });
  }
  if (want('C-names-reach-device')) {
    // Backlog 32d7069e: which of a real patch's names reach the device and the web build?
    await guard('C-names-reach-device', async () => {
      const names = ['My Patch', 'Réverb «Ü» 日本', 'Say "hi"', "O'Brien's Delay"];
      const lines = [];
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const res = await post('C-real-name-' + i, gainBase({ name }));
        expectStatus(res, 200);
        if (res.body.success !== true) throw new Error(name + ' did not compile');
        const { buf } = outputFile(res.body.outputs, 'C-real-name-' + i, 'sysex');
        const data = syx.check(buf).data;
        const web = outputFile(res.body.outputs, 'C-real-name-' + i, 'web');
        const w = await webjs.check(web.buf.toString('utf8'), makeName(name), ['Gain'], {});
        const exact = inBinary(data, name);
        const mangled = inBinary(data, makeName(name).slice(0, 23));
        lines.push(JSON.stringify(name) + ': web build name ' + JSON.stringify(w.name) + ', binary holds ' +
          (exact ? 'the real name' : 'no real name') + ', ' + (mangled ? 'the mangled name' : 'no mangled name'));
      }
      return lines.join('\n      ');
    });
  }
  if (timeoutRun) {
    await guard('C-timeout', async () => {
      const res = await timeoutRun;
      expectStatus(res, 200);
      const b = res.body;
      if (b.success !== false || !/timed out/i.test(b.message)) throw new Error('not reported as a time-out: ' + JSON.stringify(b).slice(0, 400));
      if (Object.keys(b.outputs || {}).length) throw new Error('outputs for a time-out');
      if (res.ms < 79000) throw new Error('answered after ' + res.ms + ' ms, before the 80 s floor');
      const left = await exec([container, 'sh', '-c', 'grep -l "^sleep$" /proc/[0-9]*/comm 2>/dev/null; true']);
      if (left.stdout.trim()) throw new Error('make left processes running: ' + left.stdout.trim());
      return 'HTTP 200, success:false "' + b.message + '" after ' + (res.ms / 1000).toFixed(0) + ' s, process group gone';
    });
  }
}

async function main() {
  console.log('== container ' + container);
  let timeoutRun = null;
  if (part.indexOf('C') !== -1 && want('C-timeout')) {
    // A second service process in the same container, at the 80 s floor, whose make never ends.
    // It starts first and runs while the rest does, so it adds no waiting.
    await exec(['-d', '-e', 'COMPILE_TIMEOUT=80', '-e', 'COMPILER_PORT=8081', '-e', 'COMPILER_MAKE=/check/slow-make.sh',
      container, 'node', '/srv/compiler/src/server.js']);
    const up = await exec(['-e', 'COMPILER_PORT=8081', container, 'node', '/check/post.js', 'health']);
    if (up.code !== 0) throw new Error('the time-out service did not start: ' + up.stderr);
    timeoutRun = post('C-timeout', gainBase({ name: 'Slow' }), { COMPILER_PORT: '8081' });
    timeoutRun.catch(() => {});
  }
  if (part.indexOf('A') !== -1) {
    console.log('== matrix A');
    await runA();
  }
  if (part.indexOf('B') !== -1) {
    console.log('== matrix B');
    await runB();
  }
  if (part.indexOf('C') !== -1) {
    console.log('== matrix C');
    await runC(timeoutRun);
  }
  const failed = results.filter(r => !r.ok);
  console.log('== ' + results.length + ' checks, ' + failed.length + ' failed');
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => { console.error(e.stack || e.message); process.exit(1); });
