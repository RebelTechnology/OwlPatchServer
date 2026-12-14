'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { validate } = require('../src/validate');

const dir = path.join(__dirname, 'examples');
const load = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const valid = () => load('valid-stereo.json');

// Applies a change to a fresh valid descriptor and returns its errors.
const errorsAfter = (change) => {
  const d = valid();
  change(d);
  return validate(d);
};

const assertError = (errors, fragment) =>
  assert.ok(errors.some((e) => e.includes(fragment)), `expected an error containing "${fragment}", got:\n${errors.join('\n')}`);

test('valid examples have no errors', () => {
  for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('valid-'))) {
    assert.deepStrictEqual(validate(load(f)), [], f);
  }
});

test('invalid example reports every problem', () => {
  const errors = validate(load('invalid-chain-mismatch.json'));
  assertError(errors, 'chain[0].inputs: 1 does not match the frame\'s 2 audio input channels');
  assertError(errors, 'chain[0].outputs: 1 does not match the frame\'s 2 audio output channels');
  assertError(errors, 'default: 3 is outside the range 0..2');
  assertError(errors, 'unknown hardware control "Z"');
  assertError(errors, 'has no parameter "level"');
});

test('descriptor must be an object', () => {
  assert.deepStrictEqual(validate(null), ['descriptor: must be a JSON object']);
  assert.deepStrictEqual(validate([]), ['descriptor: must be a JSON object']);
});

test('version and unknown top-level fields', () => {
  assertError(errorsAfter((d) => { d.version = 2; }), 'version: must be 1');
  assertError(errorsAfter((d) => { delete d.version; }), 'version: must be 1');
  assertError(errorsAfter((d) => { d.extra = 1; }), 'descriptor.extra: unknown field');
});

test('missing frame and chain', () => {
  assertError(errorsAfter((d) => { delete d.frame; }), 'frame: missing');
  assertError(errorsAfter((d) => { delete d.chain; }), 'chain: missing');
  assertError(errorsAfter((d) => { d.chain = []; }), 'at least one box');
});

test('frame fields are required and typed', () => {
  for (const key of ['inputs', 'outputs', 'blockSize', 'sampleRate', 'controls']) {
    assertError(errorsAfter((d) => { delete d.frame[key]; }), `frame.${key}: missing field`);
  }
  assertError(errorsAfter((d) => { d.frame.inputs = 0; }), 'frame.inputs: must be');
  assertError(errorsAfter((d) => { d.frame.outputs = 1.5; }), 'frame.outputs: must be');
  assertError(errorsAfter((d) => { d.frame.blockSize = '64'; }), 'frame.blockSize: must be');
  assertError(errorsAfter((d) => { d.frame.sampleRate = -1; }), 'frame.sampleRate: must be');
  assertError(errorsAfter((d) => { d.frame.controls = 'A'; }), 'frame.controls: must be an array');
});

test('frame controls: duplicates and bad ids', () => {
  assertError(errorsAfter((d) => { d.frame.controls.push({ id: 'A' }); }), 'duplicate hardware control "A"');
  assertError(errorsAfter((d) => { d.frame.controls.push({ id: '1 x' }); }), 'controls[3].id: must be');
  assertError(errorsAfter((d) => { d.frame.controls.push('C'); }), 'controls[3]: must be an object');
});

test('channel counts need not be stereo', () => {
  const d = valid();
  d.frame.inputs = 4;
  d.frame.outputs = 4;
  d.chain[0].inputs = 4;
  d.chain[0].outputs = 3;
  d.chain[1].inputs = 3;
  d.chain[1].outputs = 4;
  assert.deepStrictEqual(validate(d), []);
});

test('channel counts must match along the chain and the frame', () => {
  assertError(errorsAfter((d) => { d.chain[1].inputs = 1; d.chain[1].outputs = 2; }),
    'chain[1].inputs: 1 does not match the 2 outputs of the previous box "comp"');
  assertError(errorsAfter((d) => { d.frame.inputs = 1; }), 'chain[0].inputs: 2 does not match the frame\'s 1 audio input');
  assertError(errorsAfter((d) => { d.frame.outputs = 6; }), 'chain[1].outputs: 2 does not match the frame\'s 6 audio output');
});

test('box fields are required and typed', () => {
  for (const key of ['id', 'language', 'inputs', 'outputs', 'inPlace', 'parameters']) {
    assertError(errorsAfter((d) => { delete d.chain[0][key]; }), `chain[0].${key}: missing field`);
  }
  assertError(errorsAfter((d) => { d.chain[0].language = 'basic'; }), 'chain[0].language: must be one of');
  assertError(errorsAfter((d) => { d.chain[0].inPlace = 'yes'; }), 'chain[0].inPlace: must be true or false');
  assertError(errorsAfter((d) => { d.chain[0].inputs = 'two'; }), 'chain[0].inputs: must be');
  assertError(errorsAfter((d) => { d.chain[0].parameters = {}; }), 'chain[0].parameters: must be an array');
  assertError(errorsAfter((d) => { d.chain[0].color = 'red'; }), 'chain[0].color: unknown field');
  assertError(errorsAfter((d) => { d.chain[0] = 'comp'; }), 'chain[0]: must be an object');
});

test('duplicate box ids', () => {
  assertError(errorsAfter((d) => { d.chain[1].id = 'comp'; }), 'duplicate box id "comp"');
});

test('parameter fields are required and typed', () => {
  for (const key of ['name', 'min', 'max', 'default', 'unit']) {
    assertError(errorsAfter((d) => { delete d.chain[0].parameters[0][key]; }), `parameters[0].${key}: missing field`);
  }
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].min = '0'; }), 'parameters[0].min: must be a number');
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].unit = 3; }), 'parameters[0].unit: must be a string');
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].gain = 3; }), 'parameters[0].gain: unknown field');
});

test('parameter range and default', () => {
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].default = 5; }), 'default: 5 is outside the range -60..0');
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].default = -61; }), 'is outside the range');
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].min = 0; d.chain[0].parameters[0].max = 0; }), 'range is empty');
  assertError(errorsAfter((d) => { d.chain[0].parameters[0].min = 1; d.chain[0].parameters[0].max = -1; }), 'range is empty');
});

test('duplicate parameter names within a box', () => {
  assertError(errorsAfter((d) => { d.chain[0].parameters[1].name = 'threshold'; }), 'duplicate parameter "threshold"');
  // The same name in different boxes is fine.
  assert.deepStrictEqual(errorsAfter((d) => { d.chain[1].parameters[0].name = 'threshold'; d.assignments = []; }), []);
});

test('assignments are optional but typed', () => {
  assert.deepStrictEqual(errorsAfter((d) => { delete d.assignments; }), []);
  assertError(errorsAfter((d) => { d.assignments = {}; }), 'assignments: must be an array');
  assertError(errorsAfter((d) => { d.assignments[0] = 'A'; }), 'assignments[0]: must be an object');
});

test('assignment control must exist and be used once', () => {
  assertError(errorsAfter((d) => { d.assignments[0].control = 'Q'; }), 'unknown hardware control "Q"');
  assertError(errorsAfter((d) => { delete d.assignments[0].control; }), 'assignments[0].control: missing field');
  assertError(errorsAfter((d) => { d.assignments[1].control = 'A'; }), 'assigned more than once');
});

test('assignment targets', () => {
  assertError(errorsAfter((d) => { delete d.assignments[0].targets; }), 'assignments[0].targets: missing field');
  assertError(errorsAfter((d) => { d.assignments[0].targets = []; }), 'targets: must be a non-empty array');
  assertError(errorsAfter((d) => { d.assignments[0].targets[0].box = 'nope'; }), 'unknown box "nope"');
  assertError(errorsAfter((d) => { d.assignments[0].targets[0].parameter = 'nope'; }), 'box "comp" has no parameter "nope"');
  assertError(errorsAfter((d) => { delete d.assignments[0].targets[0].scale; }), 'targets[0].scale: missing field');
  assertError(errorsAfter((d) => { d.assignments[0].targets[0].offset = 'x'; }), 'targets[0].offset: must be a number');
  assertError(errorsAfter((d) => { d.assignments[0].targets[0].curve = 'log'; }), 'targets[0].curve: unknown field');
});

test('one control may drive several parameters, each with its own scale and offset', () => {
  const d = valid();
  const [first, second] = d.assignments[0].targets;
  assert.notStrictEqual(first.scale, second.scale);
  assert.notStrictEqual(first.offset, second.offset);
  assert.deepStrictEqual(validate(d), []);
});
