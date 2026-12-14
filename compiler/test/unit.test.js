'use strict';
// The compiler service's unit tests: `node --test compiler/test/` (host Node 20). Offline, no
// containers: the HTTP tests run the real server against fake-make.sh.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const config = require('../src/config');
const names = require('../src/names');
const { metadataH } = require('../src/metadata');
const { parse, makeArgs } = require('../src/request');
const { types } = require('../src/types');
const { run } = require('../src/run');
const { createServer } = require('../src/server');
const syx = require('./syx');

const cfg0 = config.load({ COMPILER_JOBS_DIR: '/jobs' });
const b64 = s => Buffer.from(s).toString('base64');
const body = extra => Object.assign({
  name: 'Gain',
  files: [{ name: 'GainPatch.hpp', content: b64('class GainPatch {};') }],
}, extra);

test('config: the time-out defaults to 180 s and is never under 80 s', () => {
  assert.strictEqual(config.load({}).timeoutS, 180);
  assert.strictEqual(config.load({ COMPILE_TIMEOUT: '80' }).timeoutS, 80);
  assert.throws(() => config.load({ COMPILE_TIMEOUT: '79' }), /at least 80/);
  assert.throws(() => config.load({ COMPILE_TIMEOUT: '1e3' }), /whole number/);
});

test('names: make sees only inert characters', () => {
  const evil = 'a"b$(rm -rf /);c`id`\n*/ d\'e\\f';
  const m = names.makeName(evil);
  assert.match(m, /^[A-Za-z0-9_.+-]+$/);
  assert.strictEqual(names.makeName('My Patch'), 'My_Patch');
  assert.strictEqual(names.makeName('$$$'), 'Patch');
  assert.strictEqual(names.makeName('x'.repeat(300)).length, 63);
});

test('names: C strings escape quotes, backslashes, ? and every non-printable or non-ASCII byte', () => {
  assert.strictEqual(names.cString('Gain'), '"Gain"');
  assert.strictEqual(names.cString('a"b\\c??=d'), '"a\\"b\\\\c\\?\\?=d"');
  assert.strictEqual(names.cString('x\ny'), '"x\\012y"');
  assert.strictEqual(names.cString('é'), '"\\303\\251"');
  assert.strictEqual(names.cString('*/'), '"*/"'); // inert inside a string literal
});

test('metadata.h: names are escaped, buttons renumbered as patch-builder.php did', () => {
  const h = metadataH({ name: 'A "q" */', inputs: 2, outputs: 1, parameters: [
    { id: 0, name: 'Gain', io: 'input', type: 'float' },
    { id: 80, name: 'Push\n', io: 'output', type: 'bool' },
  ] });
  assert.match(h, /PatchMetadata::name = "A \\"q\\" \*\/";/);
  assert.match(h, /parameter_count = 1;/);
  assert.match(h, /button_count = 1;/);
  assert.match(h, /\{0, CONTROL_INPUT, "Gain"\},/);
  assert.match(h, /\{4, CONTROL_OUTPUT, "Push\\012"\},/);
});

test('request: a C++ job, its make arguments and defaults', () => {
  const job = parse(body({ name: ' My "Gain" ', parameters: [{ id: 1, name: 'B', io: 'input', type: 'float' }] }), cfg0);
  assert.strictEqual(job.name, 'My "Gain"');
  assert.deepStrictEqual(job.targets, ['sysex', 'web']);
  assert.strictEqual(job.main, 'GainPatch.hpp');
  const args = makeArgs(job, { build: '/jobs/1/build', src: '/jobs/1/src' }, cfg0);
  assert.deepStrictEqual(args, [
    'PLATFORM=OWL2', 'BUILD=/jobs/1/build', 'PATCHSOURCE=/jobs/1/src', 'PATCHNAME=My__Gain_', 'PATCHIN=2', 'PATCHOUT=2',
    'PATCHFILE=GainPatch.hpp', 'PATCHCLASS=GainPatch', 'UGLIFYJS=' + cfg0.minifier, 'sysex', 'minify',
  ]);
});

test('config and request: the service builds for one platform and passes it to make', () => {
  assert.strictEqual(cfg0.platform, 'OWL2');
  const owl3 = config.load({ OWL_PLATFORM: 'OWL3', OWLPROGRAM_IMAGE: 'img@sha256:1', OWLPROGRAM_COMMIT: 'abc' });
  assert.deepStrictEqual([owl3.platform, owl3.image, owl3.commit], ['OWL3', 'img@sha256:1', 'abc']);
  assert.throws(() => config.load({ OWL_PLATFORM: 'OWL9' }), /OWL_PLATFORM must be one of OWL2, OWL3/);
  const job = parse(body({ platform: 'OWL3' }), owl3);
  assert.ok(makeArgs(job, { build: '/b', src: '/s' }, owl3).includes('PLATFORM=OWL3'));
  assert.throws(() => parse(body({ platform: 'OWL3' }), cfg0), /builds for OWL2, not "OWL3"/);
  assert.doesNotThrow(() => parse(body({ platform: 'OWL2' }), cfg0));
});

test('request: the main file may be named, and must be one of the files', () => {
  const files = [{ name: 'gain-util.h', content: '' }, { name: 'MainPatch.hpp', content: '' }];
  assert.strictEqual(parse(body({ files, main: 'MainPatch.hpp' }), cfg0).main, 'MainPatch.hpp');
  assert.throws(() => parse(body({ files }), cfg0), /main must be <identifier>/); // gain-util.h is first, but names no class
  assert.throws(() => parse(body({ files, main: 'Other.hpp' }), cfg0), /main must name one of the files/);
});

test('request: each compilation type gives its make variables', () => {
  const job = (compilationType, name, extra) => parse({ name: 'P', compilationType, files:
    [name].concat(extra || []).map(n => ({ name: n, content: '' })) }, cfg0);
  const vars = j => makeArgs(j, { build: '/b', src: '/s' }, cfg0).filter(a => !/^(PLATFORM|BUILD|PATCHSOURCE|PATCHNAME|PATCHIN|PATCHOUT|UGLIFYJS)=/.test(a));
  assert.deepStrictEqual(vars(job('faust', 'My-Test.dsp', ['extra.lib'])), ['FAUST=My-Test', 'sysex', 'minify']);
  assert.deepStrictEqual(vars(job('pd', 'HeavyTest.pd', ['abs.pd'])), ['HEAVY=HeavyTest', 'sysex', 'minify']);
  assert.deepStrictEqual(job('heavy', 'a.pd').targets, ['sysex', 'web', 'heavy']);
  assert.deepStrictEqual(vars(job('gen', 'Gen_1.gendsp', ['Gen_1.h', 'Gen_1.cpp'])), ['GEN=Gen_1', 'sysex', 'minify']);
  assert.deepStrictEqual(vars(job('soul', 'Synth.soulpatch', ['Synth.soul'])), ['SOUL=Synth', 'SOULFILE=Synth.soulpatch', 'sysex', 'minify']);
  assert.deepStrictEqual(vars(job('maximilian', 'MaxiSine.cpp', ['util.h'])), ['MAXIMILIAN=MaxiSine', 'sysex', 'minify']);
  // The main file is the first that may be one, and the Heavy export alone needs no make target.
  assert.strictEqual(job('faust', 'a.lib', ['b.dsp']).main, 'b.dsp');
  const only = parse({ name: 'P', compilationType: 'pd', targets: ['heavy'], files: [{ name: 'a.pd', content: '' }] }, cfg0);
  assert.deepStrictEqual(require('../src/request').makeTargets(only), []);
  assert.throws(() => job('soul', 'Not-An-Id.soul'), /main must be <identifier>/);
  assert.throws(() => job('pd', 'a.hpp'), /extension "hpp"/);
});

test('types: SOUL main class is the [[ main ]] processor or graph', () => {
  const mainClass = types.soul.mainClass;
  const f = (name, content) => ({ name, content: Buffer.from(content) });
  const soul = (main, src) => mainClass(main, [f(main, src)]);

  // A processor or graph annotated [[ main ]] gives its own name, not the file's base name.
  assert.strictEqual(soul('Reverb.soul', 'processor Reverb [[ main ]] { }'), 'Reverb');
  assert.strictEqual(soul('DiodeClipper.soul', 'graph Diode [[ main ]] { }'), 'Diode');
  // [[ main: true, ... ]], and parameters before the annotation.
  assert.strictEqual(
    soul('P.soul', 'graph Engine (int oversample) [[ main: true, description: "x" ]] { }'), 'Engine');
  // A commented-out or quoted [[ main ]] does not count; the real one does.
  assert.strictEqual(soul('P.soul',
    '// processor Commented [[ main ]]\n/* graph Blocked [[ main ]] */\n' +
    'let note = "processor Quoted [[ main ]]";\nprocessor Real [[ main ]] { }'), 'Real');
  // [[ mainx ]] is a different annotation, not counted; no [[ main ]] gives null (make's default).
  assert.strictEqual(soul('P.soul', 'processor Foo [[ mainx ]] { }'), null);
  assert.strictEqual(soul('P.soul', 'processor Foo { }'), null);

  // A .soulpatch names its source(s) through soulPatchV1.source, where [[ main ]] is read.
  const manifest = src => f('Synth.soulpatch', JSON.stringify({ soulPatchV1: { source: src } }));
  assert.strictEqual(
    mainClass('Synth.soulpatch', [manifest('Synth.soul'), f('Synth.soul', 'graph Voice [[ main ]] { }')]),
    'Voice');
  // Invalid soulpatch JSON falls back to the default (null): make keeps SOULCLASS=SOUL.
  assert.strictEqual(
    mainClass('Bad.soulpatch', [f('Bad.soulpatch', '{not json'), f('Bad.soul', 'graph V [[ main ]] { }')]),
    null);
});

test('request: a SOUL [[ main ]] class reaches make, and an out-of-range name is rejected', () => {
  const b64s = s => Buffer.from(s).toString('base64');
  const soulBody = src => ({ name: 'P', compilationType: 'soul', files: [
    { name: 'P.soulpatch', content: b64s(JSON.stringify({ soulPatchV1: { source: 'P.soul' } })) },
    { name: 'P.soul', content: b64s(src) },
  ] });
  // A graph named other than the file's base name gives SOULCLASS=<[[ main ]] name>.
  const job = parse(soulBody('graph Engine [[ main ]] { }'), cfg0);
  assert.strictEqual(job.mainClass, 'Engine');
  const vars = makeArgs(job, { build: '/b', src: '/s' }, cfg0);
  assert.ok(vars.includes('SOULCLASS=Engine'), vars.join(' '));
  // No [[ main ]]: no SOULCLASS, so make keeps its default.
  const plain = parse(soulBody('graph P { }'), cfg0);
  assert.strictEqual(plain.mainClass, undefined);
  assert.ok(!makeArgs(plain, { build: '/b', src: '/s' }, cfg0).some(a => a.startsWith('SOULCLASS=')));
  // A [[ main ]] name over 100 characters is not a valid identifier for make: 400.
  assert.throws(() => parse(soulBody('graph ' + 'A'.repeat(101) + ' [[ main ]] { }'), cfg0),
    e => e.status === 400 && /identifier of at most 100 characters/.test(e.message));
});

test('names: hvcc gets letters, digits and underscores only', () => {
  assert.strictEqual(names.heavyName('My "Patch" é'), 'My__Patch___');
  assert.strictEqual(names.heavyName('9 lives'), 'p9_lives');
});

test('matrix B: the table matches its files and every request is valid', () => {
  const { BDIR, loadB } = require('./matrix-b');
  const { sources, cases } = loadB();
  const readme = fs.readFileSync(path.join(BDIR, 'README.md'), 'utf8');
  const ids = new Set();
  cases.forEach(c => {
    assert.ok(!ids.has(c.id), c.id + ' repeats');
    ids.add(c.id);
    // Every file in the patch's directory is sent, and every file sent is in it.
    assert.deepStrictEqual(fs.readdirSync(path.join(BDIR, c.dir)).sort(), c.req.files.map(f => f.name).sort(), c.id);
    assert.ok(c.largest <= 256 * 1024, c.id + ' has a file over the 256 kB upload limit');
    assert.ok(sources[c.source], c.id + ': unknown source ' + c.source);
    assert.strictEqual(c.paths.length, c.req.files.length, c.id + ': one source path per file');
    assert.ok(readme.includes('`' + c.id + '`'), c.id + ' is not in fixtures/B/README.md');
    if (c.exclude) assert.ok(c.exclude.reason && c.exclude.error, c.id + ': an exclusion needs a reason and the error');
    const job = parse(c.req, cfg0);
    if (c.req.main) assert.strictEqual(job.main, c.req.main);
  });
  // What the plan asks of matrix B: every type with public patches, several files with the main
  // file not first, buttons, names with spaces, quotes and non-ASCII.
  ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul'].forEach(t =>
    assert.ok(cases.some(c => c.type === t && !c.exclude), 'no building ' + t + ' patch'));
  assert.ok(cases.filter(c => !c.exclude && c.req.files.length > 1 && c.req.files[0].name !== c.req.main).length >= 3);
  assert.ok(cases.some(c => !c.exclude && c.req.parameters.some(p => p.type === 'bool')));
  [/ /, /'/, /"/, /[^\x00-\x7f]/].forEach(re => assert.ok(cases.some(c => !c.exclude && re.test(c.name)), 'no name with ' + re));
  assert.ok(cases.length >= 20);
});

test('request: refuses unsafe or unexpected input', () => {
  const file = name => body({ files: [{ name, content: '' }] });
  const reject = (b, status, re) => assert.throws(() => parse(b, cfg0), e => e.status === status && re.test(e.message));
  ['../x.hpp', '.hidden.hpp', '-x.hpp', 'a/b.hpp', 'a b.hpp', '$(id).hpp', 'a;b.hpp', 'a`b`.hpp', 'x"y.hpp', 'a\nb.hpp']
    .forEach(n => reject(file(n), 400, /not an allowed file name/));
  reject(file('Gain.php'), 400, /extension "php"/);
  reject(file('Gain-Patch.hpp'), 400, /main must be/);
  reject(body({ files: [{ name: 'A.hpp', content: 'not base64!' }] }), 400, /base64/);
  reject(body({ files: [{ name: 'A.hpp', content: Buffer.alloc(256 * 1024 + 1).toString('base64') }] }), 413, /limit/);
  reject(body({ files: [{ name: 'A.hpp', content: '' }, { name: 'a.HPP', content: '' }] }), 400, /repeats/);
  reject(body({ name: '' }), 400, /name/);
  reject(body({ inputs: 2.5 }), 400, /inputs/);
  reject(body({ inputs: '2; rm' }), 400, /inputs/);
  reject(body({ parameters: [{ id: '0', name: 'x', io: 'input', type: 'float' }] }), 400, /id/);
  reject(body({ parameters: [{ id: 3, name: 'x', io: 'input', type: 'bool' }] }), 400, /id/);
  reject(body({ targets: ['sysex', 'elf'] }), 400, /targets/);
  reject(body({ compilationType: 'cobol' }), 400, /compilationType/);
  reject(body({ compilationType: 'faust' }), 400, /main must be <name>.dsp/); // GainPatch.hpp is not Faust source
  reject(body({ targets: ['heavy'] }), 400, /targets/); // the Heavy export is for pd and heavy only
  reject([], 400, /JSON object/);
});

test('run: a time-out kills the whole process group', async () => {
  const t0 = Date.now();
  const r = await run('sh', ['-c', 'sleep 30 & sleep 30; echo never'], { timeoutMs: 300, maxLogBytes: 1000, env: process.env });
  assert.strictEqual(r.timedOut, true);
  assert.ok(Date.now() - t0 < 10000);
  assert.doesNotMatch(r.stdout, /never/);
});

test('run: output is capped', async () => {
  const r = await run('sh', ['-c', 'yes | head -c 5000'], { timeoutMs: 5000, maxLogBytes: 100, env: process.env });
  assert.strictEqual(r.code, 0);
  assert.match(r.stdout, /\[4900 more bytes not shown\]/);
});

// A synthetic .syx built the way FirmwareSender builds one.
function encode7(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 7) {
    const chunk = data.slice(i, i + 7);
    let msb = 0;
    chunk.forEach((b, j) => { msb |= (b >> 7) << j; });
    out.push(msb);
    chunk.forEach(b => out.push(b & 0x7f));
  }
  return out;
}
function int5(n) {
  return encode7(Buffer.from([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]));
}
function makeSyx(bin, crc) {
  const msg = (i, payload) => [0xf0, 0x7d, 0x52, 0x10].concat(int5(i), payload, [0xf7]);
  let bytes = msg(0, int5(bin.length));
  let i = 1;
  for (let off = 0; off < bin.length; off += 210) bytes = bytes.concat(msg(i++, encode7(bin.slice(off, off + 210))));
  bytes = bytes.concat(msg(i, int5(crc === undefined ? syx.crc32(bin, 0) : crc)));
  return Buffer.from(bytes);
}

test('syx: accepts FirmwareSender framing and catches damage', () => {
  const bin = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 37) & 0xff));
  assert.strictEqual(syx.crc32(Buffer.from('123456789'), 0), 0xcbf43926); // the CRC-32 check value
  const r = syx.check(makeSyx(bin));
  assert.strictEqual(r.size, 1000);
  assert.strictEqual(r.messages, 1 + 5 + 1);
  assert.throws(() => syx.check(makeSyx(bin, 1234)), /checksum/);
  const cut = makeSyx(bin);
  assert.throws(() => syx.check(cut.slice(0, cut.length - 1)), /no F7/);
  const flipped = Buffer.from(makeSyx(bin));
  flipped[20] |= 0x80;
  assert.throws(() => syx.check(flipped), /top bit/);
});

// The HTTP service against fake-make.sh.
function post(port, data, type) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/compile',
      headers: { 'Content-Type': type || 'application/json', 'Content-Length': buf.length } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    req.on('error', reject);
    req.end(buf);
  });
}

test('server: compiles, reports failures with 200, refuses a third concurrent compile with 503', async t => {
  const jobsDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'opl-compiler-'));
  t.after(() => fs.rmSync(jobsDir, { recursive: true, force: true }));
  const cfg = Object.assign({}, cfg0, {
    jobsDir, owlDir: jobsDir, make: path.join(__dirname, 'fake-make.sh'), keepJobs: true, maxConcurrent: 2, timeoutS: 1,
  });
  const server = createServer(cfg);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;

  const ok = await post(port, body({ name: 'Gain' }));
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.success, true, JSON.stringify(ok.body));
  assert.strictEqual(Buffer.from(ok.body.outputs.sysex.content, 'base64').toString(), 'syx');
  assert.strictEqual(ok.body.outputs.web.name, 'patch.min.js');
  assert.deepStrictEqual(ok.body.compiler, { platform: 'OWL2', image: cfg0.image, commit: cfg0.commit });
  const job = fs.readdirSync(jobsDir)[0];
  assert.match(fs.readFileSync(path.join(jobsDir, job, 'build', 'Source', 'metadata.h'), 'utf8'), /name = "Gain";/);

  const broken = await post(port, body({ name: 'Broken' }));
  assert.strictEqual(broken.status, 200);
  assert.strictEqual(broken.body.success, false);
  assert.match(broken.body.stderr, /error: expected class-name/);

  const slow = await post(port, body({ name: 'Slow' }));
  assert.strictEqual(slow.status, 200);
  assert.strictEqual(slow.body.success, false);
  assert.match(slow.body.message, /timed out after 1 s/);

  // Two slow compiles hold both slots (the time-out ends them after 1 s); a third gets 503 at once.
  const a = post(port, body({ name: 'Slow' }));
  const b = post(port, body({ name: 'Slow' }));
  await new Promise(r => setTimeout(r, 200));
  const third = await post(port, body({ name: 'Gain' }));
  assert.strictEqual(third.status, 503);
  await Promise.all([a, b]);
  assert.strictEqual((await post(port, body({ name: 'Gain' }))).status, 200);

  assert.strictEqual((await post(port, '{', 'application/json')).status, 400);
  assert.strictEqual((await post(port, 'x', 'text/plain')).status, 415);
  assert.strictEqual((await post(port, body({ files: [{ name: '../x.hpp', content: '' }] }))).status, 400);
  // Nothing was written outside the job directories.
  fs.readdirSync(jobsDir).forEach(d => assert.match(d, /^[0-9a-f]{24}$/));
});

// A composition: the request is checked here, the sources are laid out for composition/bin/compose.js, and the
// answer has the shape of any other compile. compose.js is stood in for by a script that records its arguments.
const compBody = extra => Object.assign({
  name: 'My chain',
  compilationType: 'composition',
  descriptor: { version: 1 },
  boxes: {
    clip: { main: 'ClipPatch.hpp', files: [{ name: 'ClipPatch.hpp', content: b64('class ClipPatch {};') }, { name: 'Curve.h', content: b64('//') }] },
    lowpass: { main: 'LowPatch.hpp', files: [{ name: 'LowPatch.hpp', content: b64('class LowPatch {};') }] },
  },
}, extra);

test('request: a composition is a descriptor and the sources of each box', () => {
  const job = parse(compBody(), cfg0);
  assert.strictEqual(job.compilationType, 'composition');
  assert.deepStrictEqual(job.targets, ['sysex', 'web']);
  assert.deepStrictEqual(Object.keys(job.boxes), ['clip', 'lowpass']);
  assert.strictEqual(job.boxes.clip.files[1].content.toString(), '//');
  assert.deepStrictEqual(parse(compBody({ targets: ['sysex'] }), cfg0).targets, ['sysex']);
  // The sources of a language that cannot be composed get through, to be refused with their reason.
  assert.ok(parse(compBody({ boxes: { p: { main: 'p.pd', files: [{ name: 'p.pd', content: '' }] } } }), cfg0));
});

test('request: refuses a composition with unsafe or missing input', () => {
  const bad = (extra, re) => assert.throws(() => parse(compBody(extra), cfg0), re);
  bad({ descriptor: [] }, /descriptor must be an object/);
  bad({ boxes: {} }, /1 to 32 entries/);
  bad({ boxes: { '../x': { main: 'a.hpp', files: [{ name: 'a.hpp', content: '' }] } } }, /not a box id/);
  bad({ boxes: { a: { main: 'a.hpp', files: [] } } }, /at least one file/);
  bad({ boxes: { a: { main: 'b.hpp', files: [{ name: 'a.hpp', content: '' }] } } }, /main must name one of its files/);
  bad({ boxes: { a: { main: 'a.hpp', files: [{ name: '../a.hpp', content: '' }] } } }, /not an allowed file name/);
  bad({ boxes: { a: { main: 'a.exe', files: [{ name: 'a.exe', content: '' }] } } }, /extension "exe"/);
  bad({ boxes: { a: { main: 'a.hpp', files: [{ name: 'a.hpp', content: '!' }] } } }, /base64/);
  bad({ targets: ['heavy'] }, /targets must be/);
  bad({ platform: 'OWL3' }, /builds for OWL2/);
});

test('server: a composition is built by compose.js with the descriptor and the box sources only', async t => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'opl-compiler-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const compositionDir = path.join(dir, 'composition');
  fs.mkdirSync(path.join(compositionDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'owl'));
  fs.mkdirSync(path.join(dir, 'overlay'));
  fs.writeFileSync(path.join(dir, 'owl', 'Makefile'), 'old');
  fs.writeFileSync(path.join(dir, 'overlay', 'Makefile'), 'new');
  fs.writeFileSync(path.join(compositionDir, 'bin', 'compose.js'), `
const fs = require('fs');
const a = process.argv.slice(2);
const at = f => a[a.indexOf(f) + 1];
const out = at('--out');
if (JSON.parse(fs.readFileSync(a[1], 'utf8')).fail) { console.error('compose: cannot build:\\n  box "clip": nope'); process.exit(1); }
const make = fs.readFileSync(at('--local') + '/Makefile', 'utf8');
const boxes = a.filter((x, i) => a[i - 1] === '--box').map(x => x + ':' + fs.readdirSync(require('path').dirname(x.split('=')[1])).join('+'));
fs.mkdirSync(out + '/build/OWL2/build', { recursive: true });
fs.mkdirSync(out + '/build/web/build/web', { recursive: true });
fs.writeFileSync(out + '/build/OWL2/build/patch.syx', 'syx ' + make);
fs.writeFileSync(out + '/build/web/build/web/patch.js', 'js');
console.log(JSON.stringify({ boxes, target: at('--target'), platform: at('--platform'), name: at('--name') }));
`);
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  const cfg = Object.assign({}, cfg0, { jobsDir, owlDir: path.join(dir, 'owl'), overlayDir: path.join(dir, 'overlay'), compositionDir, timeoutS: 30 });
  const server = createServer(cfg);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;

  const ok = await post(port, compBody());
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.success, true, JSON.stringify(ok.body));
  // The overlay is laid over a copy of the toolchain; the toolchain itself is untouched.
  assert.strictEqual(Buffer.from(ok.body.outputs.sysex.content, 'base64').toString(), 'syx new');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'owl', 'Makefile'), 'utf8'), 'old');
  assert.strictEqual(ok.body.outputs.web.name, 'patch.js');
  const said = JSON.parse(ok.body.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(said.boxes.map(b => b.split('=')[0]), ['clip', 'lowpass']);
  assert.match(said.boxes[0], /^clip=.*\/clip\/ClipPatch.hpp:ClipPatch.hpp\+Curve.h$/);
  assert.deepStrictEqual([said.target, said.platform, said.name], ['OWL2,web', 'OWL2', 'My_chain']);

  const sysexOnly = await post(port, compBody({ targets: ['sysex'] }));
  assert.deepStrictEqual(Object.keys(sysexOnly.body.outputs), ['sysex']);

  const broken = await post(port, compBody({ descriptor: { fail: true } }));
  assert.strictEqual(broken.status, 200);
  assert.strictEqual(broken.body.success, false);
  assert.match(broken.body.stderr, /box "clip": nope/);
  assert.deepStrictEqual(broken.body.outputs, {});
  assert.deepStrictEqual(fs.readdirSync(jobsDir), []); // every job directory is removed
});
