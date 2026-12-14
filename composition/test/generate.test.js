'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { generate, CompositionError, cString, cFloat } = require('../src/generate');
const { readBox } = require('../src/boxes');

const fixtures = path.join(__dirname, 'fixtures');
const descriptor = (n) => JSON.parse(fs.readFileSync(path.join(fixtures, 'descriptors', n + '.json'), 'utf8'));
const box = (n) => readBox(path.join(fixtures, 'boxes', n, n + '.hpp'));
const file = (name, content) => ({ name, content: Buffer.from(content) });
const patchBox = (cls, extra) => ({ main: cls + '.hpp', files: [file(cls + '.hpp', `class ${cls} : public Patch {};`)].concat(extra || []) });

function refused(input, ...patterns) {
  assert.throws(() => generate(input), (e) => {
    assert.ok(e instanceof CompositionError, String(e));
    for (const p of patterns) assert.match(e.errors.join('\n'), p);
    return true;
  });
}

const chain = () => ({ clip: box('SoftClipFx'), lowpass: box('OnePoleFx') });

test('generates the host and the boxes\' sources, one flat directory', () => {
  const g = generate({ descriptor: descriptor('clip-lowpass'), boxes: chain() });
  assert.deepStrictEqual(g.files.map((f) => f.name).sort(), ['Composition.hpp', 'OnePoleFx.hpp', 'SoftClipCurve.h', 'SoftClipFx.hpp']);
  assert.strictEqual(g.hostFile, 'Composition.hpp');
  assert.strictEqual(g.hostClass, 'CompositionPatch');
  assert.match(g.host, /#include "SoftClipFx.hpp"\n#include "OnePoleFx.hpp"/);
  assert.match(g.host, /addBox<SoftClipFx>\("clip", compositionBox0Bindings, 1\);\n\s+addBox<OnePoleFx>\("lowpass", compositionBox1Bindings, 1\);/);
  assert.match(g.host, /registerParameter\(PARAMETER_A, "Cutoff"\);/);
  assert.match(g.host, /registerParameter\(PARAMETER_B, "Drive"\);/);
  assert.deepStrictEqual([g.inputs, g.outputs], [2, 2]);
  assert.deepStrictEqual(g.fileBoxes, { 'SoftClipFx.hpp': 'clip', 'SoftClipCurve.h': 'clip', 'OnePoleFx.hpp': 'lowpass' });
});

test('a control drives a parameter over its own range: normalised scale and offset', () => {
  const d = descriptor('clip-lowpass');
  d.chain[0].parameters[0] = { name: 'drive', min: -60, max: 0, default: -20, unit: 'dB' };
  d.assignments[1].targets[0] = { box: 'clip', parameter: 'drive', scale: 60, offset: -60 };
  const g = generate({ descriptor: d, boxes: chain() });
  assert.match(g.host, /\{"drive", \(int8_t\)PARAMETER_B, 1\.0f, 0\.0f\}/);
  d.assignments[1].targets[0] = { box: 'clip', parameter: 'drive', scale: 30, offset: -30 };
  assert.match(generate({ descriptor: d, boxes: chain() }).host, /\{"drive", \(int8_t\)PARAMETER_B, 0\.5f, 0\.5f\}/);
});

test('a parameter no control drives stays at its default', () => {
  const d = descriptor('clip-lowpass');
  d.chain[0].parameters[0] = { name: 'drive', min: 10, max: 30, default: 15, unit: '' };
  d.assignments = [d.assignments[0]];
  assert.match(generate({ descriptor: d, boxes: chain() }).host, /\{"drive", MappedPatchControls::NONE, 0\.0f, 0\.25f\}/);
});

test('two boxes of one patch class share the one source and keep their own bindings', () => {
  const g = generate({ descriptor: descriptor('twin-clips'), boxes: { first: box('SoftClipFx'), second: box('SoftClipFx') } });
  assert.strictEqual(g.files.filter((f) => f.name === 'SoftClipFx.hpp').length, 1);
  assert.strictEqual((g.host.match(/#include "SoftClipFx.hpp"/g) || []).length, 1);
  assert.match(g.host, /compositionBox0Bindings\[\] = \{\n  \{"drive", \(int8_t\)PARAMETER_A, 1\.0f, 0\.0f\}/);
  assert.match(g.host, /compositionBox1Bindings\[\] = \{\n  \{"drive", \(int8_t\)PARAMETER_A, 0\.5f, 0\.25f\}/);
});

test('box ids that are not C names, and names with odd characters, reach the code as safe literals', () => {
  const d = descriptor('clip-lowpass');
  d.chain[0].id = 'my-clip';
  d.assignments[1].targets[0].box = 'my-clip';
  d.frame.controls[0].name = 'Cut "off"\\\n\u00e9?';
  const g = generate({ descriptor: d, boxes: { 'my-clip': box('SoftClipFx'), lowpass: box('OnePoleFx') } });
  assert.match(g.host, /addBox<SoftClipFx>\("my-clip"/);
  assert.match(g.host, /registerParameter\(PARAMETER_A, "Cut \\"off\\"\\\\\\012\\303\\251\\077"\);/);
  assert.strictEqual(cString('a?b'), '"a\\077b"');
  assert.strictEqual(cFloat(2), '2.0f');
  assert.strictEqual(cFloat(0.5), '0.5f');
  assert.strictEqual(cFloat(0.375), '0.375f');
});

test('refuses a language no composition can contain', () => {
  const d = descriptor('clip-lowpass');
  d.chain[1].language = 'soul';
  refused({ descriptor: d, boxes: chain() }, /chain\[1\] \(box "lowpass"\): language "soul" is not supported in a composition/);
});

test('refuses a box that is not safe in place', () => {
  const d = descriptor('clip-lowpass');
  d.chain[0].inPlace = false;
  refused({ descriptor: d, boxes: chain() }, /chain\[0\] \(box "clip"\): not safe in place/);
});

test('refuses a descriptor the validator refuses, with its messages', () => {
  const d = descriptor('clip-lowpass');
  d.chain[1].inputs = 1;
  refused({ descriptor: d, boxes: chain() }, /descriptor: chain\[1\]\.inputs: 1 does not match the 2 outputs of the previous box "clip"/);
  refused({ descriptor: 'not an object', boxes: {} }, /descriptor: descriptor: must be a JSON object/);
});

test('reports every problem at once', () => {
  const d = descriptor('clip-lowpass');
  d.chain[0].language = 'pd';
  d.chain[1].inPlace = false;
  try {
    generate({ descriptor: d, boxes: chain() });
    assert.fail('generated');
  } catch (e) {
    assert.strictEqual(e.errors.length, 2);
  }
});

test('refuses sources that are missing, extra or unusable', () => {
  const d = descriptor('clip-lowpass');
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx') } }, /chain\[1\] \(box "lowpass"\): no sources given/);
  refused({ descriptor: d, boxes: Object.assign(chain(), { other: box('ProbeFx') }) }, /sources given for "other", which is not a box of the chain/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: { main: 'Missing.hpp', files: box('OnePoleFx').files } } },
    /main file "Missing.hpp" is not among its sources/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: { main: 'OnePoleFx.cpp', files: [file('OnePoleFx.cpp', 'class OnePoleFx {};')] } } },
    /main file "OnePoleFx.cpp" must be <ClassName>\.h\|hh\|hpp/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: patchBox('OnePoleFx', [file('notes.txt', 'x')]) } },
    /"notes.txt" is not a C\+\+ source file name/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: patchBox('OnePoleFx', [file('../evil.h', 'x')]) } },
    /"\.\.\/evil\.h" is not a C\+\+ source file name/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: patchBox('OnePoleFx', [file('Composition.hpp', 'x')]) } },
    /"Composition.hpp" is the name of the generated host file/);
});

test('refuses a main file that does not declare its class, or a class the composition uses', () => {
  const d = descriptor('clip-lowpass');
  const wrong = { main: 'OnePoleFx.hpp', files: [file('OnePoleFx.hpp', '// class OnePoleFx {};\nclass Other : public Patch {};')] };
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: wrong } }, /main file "OnePoleFx.hpp" does not declare class OnePoleFx/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: patchBox('CompositionPatch') } }, /patch class "CompositionPatch" is a name the composition uses/);
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: patchBox('CompositePatch') } }, /patch class "CompositePatch" is a name the composition uses/);
});

test('refuses two boxes whose same-named files differ', () => {
  const d = descriptor('clip-lowpass');
  const a = patchBox('SoftClipFx', [file('Shared.h', 'int a;')]);
  const b = patchBox('OnePoleFx', [file('Shared.h', 'int b;')]);
  refused({ descriptor: d, boxes: { clip: a, lowpass: b } }, /"Shared.h" differs from the file of that name in box "clip"/);
  const same = patchBox('OnePoleFx', [file('Shared.h', 'int a;')]);
  assert.doesNotThrow(() => generate({ descriptor: d, boxes: { clip: a, lowpass: same } }));
});

test('refuses a box that draws on the screen', () => {
  const d = descriptor('clip-lowpass');
  const screen = { main: 'OnePoleFx.hpp', files: [file('OnePoleFx.hpp', 'class OnePoleFx : public MonochromeScreenPatch {};')] };
  refused({ descriptor: d, boxes: { clip: box('SoftClipFx'), lowpass: screen } }, /uses a screen patch class/);
});

test('refuses a control that is not an OWL parameter, and a parameter two controls drive', () => {
  const d = descriptor('clip-lowpass');
  d.frame.controls[0].id = 'PUSH';
  d.assignments[0].control = 'PUSH';
  refused({ descriptor: d, boxes: chain() }, /assignments\[0\]\.control: "PUSH" is not an OWL parameter \(A to H, AA to DH\)/);
  const e = descriptor('clip-lowpass');
  e.assignments[1].targets.push({ box: 'lowpass', parameter: 'cutoff', scale: 1, offset: 0 });
  refused({ descriptor: e, boxes: chain() }, /parameter "cutoff" of box "lowpass" is already driven by control "A"/);
});
