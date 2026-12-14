'use strict';
// Builds compositions with Faust boxes natively against OwlProgram's real Patch, PatchProcessor and CompositePatch
// (no hardware) and runs the checks of native/harness.cpp on the real Faust output: Faust boxes beside a C++ box,
// two different Faust dsp files, and two boxes of one dsp file give the samples their arithmetic gives.
// The translation is faust in the toolchain image, so this needs docker; ci/full.d/78-composition-build.sh runs it.
// usage: node faust-native.js <toolchain image> <work dir>   (OWLPROGRAM_DIR: the OwlProgram checkout)
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { generate } = require('../src/generate');
const faust = require('../src/faust');
const { readBox } = require('../src/boxes');

const [image, workArg] = process.argv.slice(2);
const work = path.resolve(workArg);
const here = __dirname;
const owl = process.env.OWLPROGRAM_DIR || path.resolve(here, '../../../OwlProgram');
const box = (n, ext) => readBox(path.join(here, 'fixtures/boxes', n, n + ext));
const descriptor = (n) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures/descriptors', n + '.json'), 'utf8'));

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`${cmd} ${args.slice(0, 4).join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
    process.exit(1);
  }
  return r.stdout;
}

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, 'rt'), { recursive: true });
const runtime = ['basicmaths', 'fastlog', 'fastpow'].map((f) => {
  const o = path.join(work, 'rt', f + '.o');
  run('gcc', ['-c', '-std=gnu11', '-I' + owl + '/LibSource', '-I' + owl + '/Source', '-I' + owl + '/Libraries', `${owl}/LibSource/${f}.c`, '-o', o]);
  return o;
});

function check(name, descriptorName, boxes, define) {
  const faustBoxes = Object.entries(boxes).filter(([, b]) => b.main.endsWith('.dsp'))
    .map(([id, b]) => ({ id, main: b.main, base: b.main.replace(/\.dsp$/, ''), files: b.files }));
  const translated = faust.translate({ boxes: faustBoxes, image, owlprogram: owl });
  if (translated.errors.length) { console.error(translated.errors.join('\n')); process.exit(1); }
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  const generated = generate({ descriptor: descriptor(descriptorName), boxes, translated });
  for (const f of generated.files) fs.writeFileSync(path.join(dir, f.name), f.content);
  const exe = path.join(dir, 'harness');
  run('g++', ['-std=gnu++17', '-DUSE_PATCH_CONTROLS', '-D' + define, '-include', 'stddef.h', '-D__PROGRAM_START=1',
    '-I' + dir, '-I' + owl + '/Source', '-I' + owl + '/LibSource', '-I' + owl + '/Libraries', '-I' + owl + '/Libraries/KissFFT', '-I' + owl + '/Libraries/CMSIS/DSP/Include',
    path.join(here, 'native/harness.cpp'),
    ...['Source/Patch.cpp', 'Source/PatchProcessor.cpp', 'LibSource/FloatArray.cpp', 'LibSource/Resource.cpp',
      'LibSource/SimpleValue.cpp', 'LibSource/PatchParameter.cpp', 'LibSource/VoltsPerOctave.cpp'].map((f) => path.join(owl, f)),
    ...runtime, '-lm', '-o', exe]);
  const out = run(exe, [], dir);
  if (!/PASSED/.test(out)) { console.error(`${name}: ${out}`); process.exit(1); }
  console.log(`${name}: ${out.trim().split('\n').join('; ')}`);
}

check('mixed', 'clip-faustgain', { clip: box('SoftClipFx', '.hpp'), gain: box('FaustGain', '.dsp') }, 'TEST_FAUST_MIXED');
check('pair', 'faust-pair', { gain: box('FaustGain', '.dsp'), level: box('FaustLevel', '.dsp') }, 'TEST_FAUST_PAIR');
check('twin', 'faust-twin', { first: box('FaustGain', '.dsp'), second: box('FaustGain', '.dsp') }, 'TEST_FAUST_TWIN');
