'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { generate, CompositionError } = require('../src/generate');
const { adapt, names } = require('../src/faust');
const { readBox } = require('../src/boxes');
const { faustOutput } = require('./faust-output');

const fixtures = path.join(__dirname, 'fixtures');
const descriptor = (n) => JSON.parse(fs.readFileSync(path.join(fixtures, 'descriptors', n + '.json'), 'utf8'));
const cpp = (n) => readBox(path.join(fixtures, 'boxes', n, n + '.hpp'));
const dsp = (n) => readBox(path.join(fixtures, 'boxes', n, n + '.dsp'));
const support = [{ name: 'faustmath.h', content: Buffer.from('// math\n') }];
const gainWidgets = [{ label: 'gain', owl: 'A' }];
const levelWidgets = [{ label: 'drive', owl: 'B' }];
// translations of the two fixture dsp files
const translated = (extra) => ({
  outputs: Object.assign({
    gain: faustOutput('FaustGain', { widgets: gainWidgets }),
    level: faustOutput('FaustLevel', { widgets: levelWidgets }),
  }, extra),
  support,
});

function refused(input, ...patterns) {
  assert.throws(() => generate(input), (e) => {
    assert.ok(e instanceof CompositionError, String(e));
    for (const p of patterns) assert.match(e.errors.join('\n'), p);
    return true;
  });
}

test('a Faust box beside a C++ box: its translation gets names of its own and goes into the one source directory', () => {
  const g = generate({ descriptor: descriptor('clip-faustgain'), boxes: { clip: cpp('SoftClipFx'), gain: dsp('FaustGain') }, translated: translated() });
  assert.deepStrictEqual(g.files.map((f) => f.name).sort(),
    ['Composition.hpp', 'FaustGainFaustPatch.hpp', 'SoftClipCurve.h', 'SoftClipFx.hpp', 'faustmath.h']);
  assert.match(g.host, /#include "SoftClipFx.hpp"\n#include "FaustGainFaustPatch.hpp"/);
  assert.match(g.host, /addBox<SoftClipFx>\("clip", compositionBox0Bindings, 1\);\n\s+addBox<FaustGainFaustPatch>\("gain", compositionBox1Bindings, 1\);/);
  assert.match(g.host, /\{"gain", \(int8_t\)PARAMETER_A, 1\.0f, 0\.0f\}/);
  const header = g.files.find((f) => f.name === 'FaustGainFaustPatch.hpp').content.toString();
  assert.match(header, /#ifndef __FaustGainFaustPatch_h__/);
  assert.match(header, /class FaustGainFaustPatch : public Patch/);
  assert.match(header, /class FaustGainFaustDsp : public dsp/);
  assert.doesNotMatch(header, /\bFaustPatch\b/);
});

test('two Faust boxes of different dsp files share no name but the architecture\'s common infrastructure', () => {
  const g = generate({ descriptor: descriptor('faust-pair'), boxes: { gain: dsp('FaustGain'), level: dsp('FaustLevel') }, translated: translated() });
  const text = (n) => g.files.find((f) => f.name === n).content.toString();
  const a = text('FaustGainFaustPatch.hpp');
  const b = text('FaustLevelFaustPatch.hpp');
  const declared = (t) => [...t.matchAll(/^\s*(?:class|#define|#ifndef)\s+(\w+)/gm)].map((m) => m[1]);
  const shared = [...new Set(declared(a).filter((n) => declared(b).includes(n)))];
  // the guards the architecture file puts around what every box shares
  assert.deepStrictEqual(shared.sort(), ['__FaustCommonInfrastructure__', '__FaustOwlFunctions__', 'OwlUI'].sort());
  assert.strictEqual(g.files.filter((f) => f.name === 'faustmath.h').length, 1);
  // the extern "C" functions are defined once, by whichever header comes first
  for (const t of [a, b]) assert.match(t, /#ifndef __FaustOwlFunctions__\n#define __FaustOwlFunctions__\nextern "C" \{[\s\S]*\}\n+#endif \/\/ __FaustOwlFunctions__\n+#endif \/\/ __\w+FaustPatch_h__/);
});

test('two boxes of one Faust dsp share the one translation and keep their own bindings', () => {
  const g = generate({
    descriptor: descriptor('faust-twin'),
    boxes: { first: dsp('FaustGain'), second: dsp('FaustGain') },
    translated: { outputs: { first: faustOutput('FaustGain', { widgets: gainWidgets }), second: faustOutput('FaustGain', { widgets: gainWidgets }) }, support },
  });
  assert.strictEqual(g.files.filter((f) => f.name === 'FaustGainFaustPatch.hpp').length, 1);
  assert.strictEqual((g.host.match(/#include "FaustGainFaustPatch.hpp"/g) || []).length, 1);
  assert.strictEqual((g.host.match(/addBox<FaustGainFaustPatch>/g) || []).length, 2);
  assert.match(g.host, /compositionBox0Bindings\[\] = \{\n  \{"gain", \(int8_t\)PARAMETER_A/);
  assert.match(g.host, /compositionBox1Bindings\[\] = \{\n  \{"gain", \(int8_t\)PARAMETER_B/);
});

test('adapt refuses output that is not the architecture file\'s', () => {
  assert.match(adapt('int main(){}', 'X').error, /is not what OwlProgram's architecture file makes/);
  assert.match(adapt(faustOutput('X').replace('extern "C"', 'extern "D"'), 'X').error, /no class XFaustPatch and extern "C" block/);
  assert.deepStrictEqual(names('X'), { dsp: 'XFaustDsp', patch: 'XFaustPatch', file: 'XFaustPatch.hpp' });
});

test('refuses a Faust box with no translation, a bad main file, or other files than .dsp and .lib', () => {
  const d = descriptor('clip-faustgain');
  const boxes = { clip: cpp('SoftClipFx'), gain: dsp('FaustGain') };
  refused({ descriptor: d, boxes }, /chain\[1\] \(box "gain"\): no Faust translation of "FaustGain.dsp" was given/);
  const bad = { main: 'my-gain.dsp', files: [{ name: 'my-gain.dsp', content: Buffer.from('process = _;') }] };
  refused({ descriptor: d, boxes: { clip: cpp('SoftClipFx'), gain: bad }, translated: translated() }, /main file "my-gain.dsp" must be <Name>\.dsp, with a name that is a C identifier/);
  const other = { main: 'FaustGain.dsp', files: dsp('FaustGain').files.concat([{ name: 'notes.txt', content: Buffer.from('x') }]) };
  refused({ descriptor: d, boxes: { clip: cpp('SoftClipFx'), gain: other }, translated: translated() }, /"notes.txt" is not a Faust source file name/);
});

test('refuses channel counts that differ from the descriptor\'s, and parameters without an OWL widget', () => {
  const d = descriptor('clip-faustgain');
  const boxes = { clip: cpp('SoftClipFx'), gain: dsp('FaustGain') };
  const mono = { outputs: { gain: faustOutput('FaustGain', { inputs: 1, outputs: 1, widgets: gainWidgets }) }, support };
  refused({ descriptor: d, boxes, translated: mono }, /"FaustGain.dsp" has 1 input and 1 output channels, the descriptor says 2 and 2/);
  const undeclared = { outputs: { gain: faustOutput('FaustGain', { widgets: [{ label: 'gain' }] }) }, support };
  refused({ descriptor: d, boxes, translated: undeclared }, /parameter "gain" is not a widget of "FaustGain.dsp" with an OWL declaration/);
  const button = { outputs: { gain: faustOutput('FaustGain', { widgets: [{ label: 'gain', owl: 'PUSH' }] }) }, support };
  refused({ descriptor: d, boxes, translated: button }, /parameter "gain" is not a widget/);
  const other = { outputs: { gain: faustOutput('FaustGain', { widgets: [{ label: 'level', owl: 'A' }] }) }, support };
  refused({ descriptor: d, boxes, translated: other }, /parameter "gain" is not a widget/);
});

test('refuses more than one box that uses the architecture\'s single MIDI allocator or V/Oct converter', () => {
  const boxes = { gain: dsp('FaustGain'), level: dsp('FaustLevel') };
  const both = (extra) => ({
    outputs: { gain: faustOutput('FaustGain', Object.assign({ widgets: gainWidgets }, extra)), level: faustOutput('FaustLevel', Object.assign({ widgets: levelWidgets }, extra)) },
    support,
  });
  refused({ descriptor: descriptor('faust-pair'), boxes, translated: both({ options: '[midi:on]' }) }, /boxes "gain" and "level" all use MIDI \(\[midi:on\]\).*at most one Faust box may/);
  refused({ descriptor: descriptor('faust-pair'), boxes, translated: both({ owl: '[voct:input]' }) }, /boxes "gain" and "level" all use V\/Oct/);
  assert.doesNotThrow(() => generate({
    descriptor: descriptor('faust-pair'),
    boxes,
    translated: { outputs: { gain: faustOutput('FaustGain', { widgets: gainWidgets, options: '[midi:on]' }), level: faustOutput('FaustLevel', { widgets: levelWidgets }) }, support },
  }));
});

test('refuses the other languages, each with the reason', () => {
  const reasons = {
    pd: /language "pd" is not supported in a composition: the Heavy export has an OWL wrapper with fixed names \(class HeavyPatch/,
    pdlang: /language "pdlang" is not supported in a composition: pdlang has no OWL build/,
    gen: /language "gen" is not supported in a composition: the Gen export shares one library \(genlib\)/,
    soul: /language "soul" is not supported in a composition: the SOUL export is reached through a header with a fixed name \(soul\.hpp\)/,
  };
  for (const [language, pattern] of Object.entries(reasons)) {
    const d = descriptor('clip-lowpass');
    d.chain[1].language = language;
    refused({ descriptor: d, boxes: { clip: cpp('SoftClipFx'), lowpass: cpp('OnePoleFx') } }, pattern, /Boxes may be written in cpp or faust/);
  }
});

test('refuses a dsp with a soundfile', () => {
  const out = faustOutput('FaustGain', { widgets: gainWidgets }).replace('ui_interface->closeBox();', 'ui_interface->addSoundfile("s", "{}", &fSoundfile0);\n\t\tui_interface->closeBox();');
  refused({ descriptor: descriptor('clip-faustgain'), boxes: { clip: cpp('SoftClipFx'), gain: dsp('FaustGain') }, translated: { outputs: { gain: out }, support } },
    /"FaustGain.dsp" uses a soundfile/);
});
