'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const compose = path.join(__dirname, '../bin/compose.js');
const fixtures = path.join(__dirname, 'fixtures');
const box = (n) => path.join(fixtures, 'boxes', n, n + '.hpp');
const out = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'composition-cli-'));
test.after(() => fs.rmSync(out, { recursive: true, force: true }));

const run = (...args) => spawnSync(process.execPath, [compose, ...args], { encoding: 'utf8' });

test('generate writes the sources to <out>/src', () => {
  const r = run('generate', path.join(fixtures, 'descriptors/clip-lowpass.json'), '--box', 'clip=' + box('SoftClipFx'),
    '--box', 'lowpass=' + box('OnePoleFx'), '--out', out);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(fs.readdirSync(path.join(out, 'src')).sort(), ['Composition.hpp', 'OnePoleFx.hpp', 'SoftClipCurve.h', 'SoftClipFx.hpp']);
});

test('a descriptor that cannot be built is refused with every reason and a failing exit status', () => {
  const d = JSON.parse(fs.readFileSync(path.join(fixtures, 'descriptors/clip-lowpass.json'), 'utf8'));
  d.chain[0].language = 'soul';
  d.chain[1].inPlace = false;
  const file = path.join(out, 'bad.json');
  fs.writeFileSync(file, JSON.stringify(d));
  const r = run('generate', file, '--box', 'clip=' + box('SoftClipFx'), '--box', 'lowpass=' + box('OnePoleFx'), '--out', path.join(out, 'bad'));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /language "soul" is not supported in a composition: the SOUL export/);
  assert.match(r.stderr, /not safe in place/);
  assert.ok(!fs.existsSync(path.join(out, 'bad', 'src', 'Composition.hpp')));
});

test('a build without a toolchain image says so; a missing box source is named', () => {
  const d = path.join(fixtures, 'descriptors/clip-lowpass.json');
  assert.match(run('build', d, '--box', 'clip=' + box('SoftClipFx'), '--box', 'lowpass=' + box('OnePoleFx'), '--out', out).stderr, /needs a toolchain image/);
  assert.match(run('generate', d, '--box', 'clip=/no/such/Clip.hpp', '--out', out).stderr, /box main file \/no\/such\/Clip\.hpp does not exist/);
  assert.match(run('generate', d, '--out', out).stderr, /no sources given/);
  assert.match(run('frobnicate').stderr, /usage/);
});

test('a Faust box needs a toolchain image to be translated, and says so', () => {
  const d = path.join(fixtures, 'descriptors/clip-faustgain.json');
  const r = run('generate', d, '--box', 'clip=' + box('SoftClipFx'), '--box', 'gain=' + path.join(fixtures, 'boxes/FaustGain/FaustGain.dsp'), '--out', out);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /a Faust box is translated with faust in the toolchain image: give --image OWL2=IMAGE or --image OWL3=IMAGE/);
});

test('a language that cannot be composed is refused before any build, with the reason', () => {
  const d = JSON.parse(fs.readFileSync(path.join(fixtures, 'descriptors/clip-lowpass.json'), 'utf8'));
  d.chain[1].language = 'pd';
  const file = path.join(out, 'pd.json');
  fs.writeFileSync(file, JSON.stringify(d));
  const r = run('build', file, '--box', 'clip=' + box('SoftClipFx'), '--box', 'lowpass=' + box('OnePoleFx'), '--out', path.join(out, 'pd'), '--image', 'OWL2=none');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /chain\[1\] \(box "lowpass"\): language "pd" is not supported in a composition: the Heavy export/);
});
