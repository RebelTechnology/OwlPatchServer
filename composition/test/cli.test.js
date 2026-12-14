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
  d.chain[0].language = 'faust';
  d.chain[1].inPlace = false;
  const file = path.join(out, 'bad.json');
  fs.writeFileSync(file, JSON.stringify(d));
  const r = run('generate', file, '--box', 'clip=' + box('SoftClipFx'), '--box', 'lowpass=' + box('OnePoleFx'), '--out', path.join(out, 'bad'));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /language "faust" is not supported/);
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
