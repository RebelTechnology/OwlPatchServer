'use strict';
// Builds the generated composition natively against OwlProgram's real Patch, PatchProcessor and
// CompositePatch (no hardware, no container) and runs the host-side checks in native/harness.cpp:
// the chain gives what the patches give one after the other, every box is handed the one buffer, two
// boxes of one class keep their own parameters. Needs g++ and an OwlProgram checkout
// (OWLPROGRAM_DIR, default: ../OwlProgram beside the repository).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { generate } = require('../src/generate');
const { readBox } = require('../src/boxes');

const here = __dirname;
const owl = process.env.OWLPROGRAM_DIR || path.resolve(here, '../../../OwlProgram');
const boxDir = (n) => path.join(here, 'fixtures/boxes', n, n + '.hpp');
const descriptor = (n) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures/descriptors', n + '.json'), 'utf8'));
const have = spawnSync('g++', ['--version']).status === 0 && fs.existsSync(path.join(owl, 'LibSource/CompositePatch.h'));
const skip = have ? false : `needs g++ and OwlProgram's CompositePatch.h (OWLPROGRAM_DIR=${owl})`;

const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'composition-native-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${cmd} ${args.slice(0, 4).join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

let runtimeObjects;
function runtime() {
  if (runtimeObjects) return runtimeObjects;
  const dir = path.join(work, 'rt');
  fs.mkdirSync(dir);
  runtimeObjects = ['basicmaths', 'fastlog', 'fastpow'].map((f) => {
    const o = path.join(dir, f + '.o');
    run('gcc', ['-c', '-std=gnu11', '-I' + owl + '/LibSource', '-I' + owl + '/Source', '-I' + owl + '/Libraries', `${owl}/LibSource/${f}.c`, '-o', o]);
    return o;
  });
  return runtimeObjects;
}

// Generates the composition, builds the harness with the check `define` and runs it.
function harness(name, descriptorName, boxes, define) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  const generated = generate({ descriptor: descriptor(descriptorName), boxes });
  for (const f of generated.files) fs.writeFileSync(path.join(dir, f.name), f.content);
  const exe = path.join(dir, 'harness');
  run('g++', ['-std=gnu++17', '-DUSE_PATCH_CONTROLS', '-D' + define, '-include', 'stddef.h', '-D__PROGRAM_START=1',
    '-I' + dir, '-I' + owl + '/Source', '-I' + owl + '/LibSource', '-I' + owl + '/Libraries', '-I' + owl + '/Libraries/KissFFT', '-I' + owl + '/Libraries/CMSIS/DSP/Include',
    path.join(here, 'native/harness.cpp'),
    ...['Source/Patch.cpp', 'Source/PatchProcessor.cpp', 'LibSource/FloatArray.cpp', 'LibSource/Resource.cpp',
      'LibSource/SimpleValue.cpp', 'LibSource/PatchParameter.cpp'].map((f) => path.join(owl, f)),
    ...runtime(), '-lm', '-o', exe]);
  return { out: run(exe, [], dir), dir, generated };
}

const clip = () => readBox(boxDir('SoftClipFx'));
const lowpass = () => readBox(boxDir('OnePoleFx'));

test('two chained patches give the same samples as the two patches one after the other', { skip }, () => {
  const { out } = harness('equal', 'clip-lowpass', { clip: clip(), lowpass: lowpass() }, 'TEST_EQUAL');
  assert.match(out, /^0 of 200 blocks differ/m);
  assert.match(out, /PASSED/);
});

test('every box is given the buffer the host was given, and nothing is copied between boxes', { skip }, () => {
  const { out, generated } = harness('probe', 'clip-probe-lowpass',
    { clip: clip(), probe: readBox(boxDir('ProbeFx')), lowpass: lowpass() }, 'TEST_PROBE');
  assert.match(out, /PASSED/);
  // The host does nothing but call each box with its own `audio` argument.
  const host = generated.host;
  assert.doesNotMatch(host, /memcpy|memmove|copyFrom|copyTo|AudioBuffer::create|createMemoryBuffer|FloatArray::create|new AudioBuffer/);
  const runtimeHeader = fs.readFileSync(path.join(owl, 'LibSource/CompositePatch.h'), 'utf8');
  assert.doesNotMatch(runtimeHeader.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''),
    /memcpy|memmove|copyFrom|copyTo|AudioBuffer::create|createMemoryBuffer|FloatArray::create|new AudioBuffer|getSamples/);
  assert.strictEqual((runtimeHeader.match(/boxes\[i\]->processAudio\(audio\)/g) || []).length, 1);
});

test('two boxes of one patch class each get their own parameter', { skip }, () => {
  const { out, generated } = harness('twin', 'twin-clips', { first: clip(), second: clip() }, 'TEST_TWIN');
  assert.match(out, /PASSED/);
  assert.strictEqual(generated.files.filter((f) => f.name === 'SoftClipFx.hpp').length, 1);
  assert.strictEqual((generated.host.match(/addBox<SoftClipFx>/g) || []).length, 2);
});
