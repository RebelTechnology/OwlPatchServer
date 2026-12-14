'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { boxErrors, mergeBoxErrors, formatBoxErrors } = require('../src/diagnostics');

const fileBoxes = { 'ClipPatch.hpp': 'clip', 'Helper.h': 'clip', 'GainPatch.hpp': 'gain' };

const gccLog = [
  "In file included from /job/src/Composition.hpp:4,",
  "                 from /owl/Source/Patch.cpp:2:",
  "/job/src/ClipPatch.hpp: In member function 'virtual void ClipPatch::processAudio(AudioBuffer&)':",
  "/job/src/ClipPatch.hpp:12:5: error: 'gain' was not declared in this scope",
  "   12 |     gain = 1;",
  "      |     ^~~~",
  "/job/src/Helper.h:3:1: note: 'gain' declared here",
  "/job/src/GainPatch.hpp:9:3: warning: unused variable 'x' [-Wunused-variable]",
  "    9 |   int x;",
  "/job/src/GainPatch.hpp:20:3: error: expected ';' before '}' token",
  "make[1]: *** [/owl/compile.mk:50: build/Source/Patch.o] Error 1",
  "make: *** [Makefile:90: sysex] Error 2",
].join('\n');

test('gives each box the errors in its own files, without paths or the make errors', () => {
  const found = boxErrors(gccLog, fileBoxes);
  assert.deepStrictEqual(found.map((f) => f.box), ['clip', 'gain']);
  assert.deepStrictEqual(found[0].errors, ["ClipPatch.hpp:12:5: error: 'gain' was not declared in this scope\n   12 |     gain = 1;\n      |     ^~~~\nHelper.h:3:1: note: 'gain' declared here"]);
  assert.deepStrictEqual(found[1].errors, ["GainPatch.hpp:20:3: error: expected ';' before '}' token"]);
  assert.doesNotMatch(JSON.stringify(found), /\/job|make|warning/);
});

test('reads clang (the web build) the same way', () => {
  const log = "/job/src/GainPatch.hpp:7:9: error: use of undeclared identifier 'q'\n    7 |   q = 2;\n      |   ^\n1 error generated.\nemcc: error: '/emsdk/clang' failed (returned 1)\nmake: *** [web] Error 1\n";
  assert.deepStrictEqual(boxErrors(log, fileBoxes), [{ box: 'gain', errors: ["GainPatch.hpp:7:9: error: use of undeclared identifier 'q'\n    7 |   q = 2;\n      |   ^"] }]);
});

test('leaves out errors that are in no box\'s file', () => {
  assert.deepStrictEqual(boxErrors("/job/src/Composition.hpp:3:1: error: nope\nmake: *** Error 1\n", fileBoxes), []);
  assert.deepStrictEqual(boxErrors('', fileBoxes), []);
});

test('merges the errors of the device and web builds, each once', () => {
  const merged = mergeBoxErrors([[{ box: 'a', errors: ['x', 'y'] }], [{ box: 'a', errors: ['y', 'z'] }, { box: 'b', errors: ['w'] }]]);
  assert.deepStrictEqual(merged, [{ box: 'a', errors: ['x', 'y', 'z'] }, { box: 'b', errors: ['w'] }]);
  assert.strictEqual(formatBoxErrors([{ box: 'b', errors: ['w', 'v'] }]), 'box "b" does not compile:\nw\nv');
});
