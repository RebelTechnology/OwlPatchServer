'use strict';
// The patches seeded and compiled for the two PH3 preview checks (test/hw-sample.sh and
// ci/full.d/73-preview.sh), one per compilation type, from the known-good matrix-A fixtures in
// compiler/test/fixtures/ (the same patches ci/full.d/71-compile-matrix.sh builds). Each entry
// carries what the API's create+build path needs (name, compilationType, parameters, source
// files, the main file when it is not the first) and what the browser preview needs to be heard
// (`web`: buttons to press or MIDI notes to send before audio is measured, as compiler/test/
// matrix.js uses with webjs.js). The web build's patch name is the make-mangled name
// (compiler/src/names.js makeName); here every name is already a plain identifier, so it is
// unchanged.
//
//   const { patches, fixtureDir } = require('./patches');
//
// `patches` is ordered cpp, faust, pd, gen, soul, maximilian: one per type, pd carrying the
// Heavy C export, maximilian the sixth buildable type. `fixtureDir` is compiler/test/fixtures.

const path = require('path');

const fixtureDir = path.resolve(__dirname, '../../compiler/test/fixtures');

const float = (id, name) => ({ id, name, io: 'input', type: 'float' });

// dir/name are relative to fixtureDir; `main` names the main file when it is not files[0].
const patches = [
  {
    key: 'cpp',
    name: 'CppTest',
    compilationType: 'cpp',
    inputs: 2,
    outputs: 2,
    parameters: [ float(0, 'Gain') ],
    files: [ 'Cpp/CppTestPatch.hpp' ],
    paramNames: [ 'Gain' ],
    description: 'C++ test patch (OwlProgram TestPatches/CppTestPatch). A gain stage.',
  },
  {
    key: 'faust',
    name: 'FaustTest',
    compilationType: 'faust',
    inputs: 2,
    outputs: 2,
    parameters: [],
    files: [ 'Faust/FaustTest.dsp' ],
    paramNames: [],
    // Pressing button 4 (BUTTON_A) makes the Faust test patch produce sound.
    web: { buttons: [ 4 ] },
    description: 'FAUST test patch. Press button A to hear it.',
  },
  {
    key: 'pd',
    name: 'HeavyPd',
    compilationType: 'pd',
    inputs: 2,
    outputs: 2,
    parameters: [],
    files: [ 'Heavy/HeavyTest.pd' ],
    targets: [ 'sysex', 'web', 'heavy' ],
    paramNames: [],
    description: 'Pure Data test patch compiled through Heavy (with the Heavy C export).',
  },
  {
    key: 'gen',
    name: 'MIDItestMinMax',
    compilationType: 'gen',
    inputs: 2,
    outputs: 2,
    parameters: [],
    files: [ 'Gen/MIDItestMinMax.gendsp', 'Gen/MIDItestMinMax.h', 'Gen/MIDItestMinMax.cpp' ],
    main: 'MIDItestMinMax.gendsp',
    paramNames: [],
    description: 'gen~ test patch (Max/MSP gen export).',
  },
  {
    key: 'soul',
    name: 'SineSynth',
    compilationType: 'soul',
    inputs: 2,
    outputs: 2,
    parameters: [],
    files: [ 'Soul/SineSynth.soul' ],
    paramNames: [],
    // A SOUL sine synth is silent until it gets a MIDI note.
    web: { midi: [ [ 0x90, 60, 100 ] ] },
    description: 'SOUL sine synth. Send it a MIDI note (middle C) to hear it.',
  },
  {
    key: 'maximilian',
    name: 'MaxiSine',
    compilationType: 'maximilian',
    inputs: 2,
    outputs: 2,
    parameters: [ float(0, 'Frequency') ],
    files: [ 'Maximilian/MaxiSine.cpp' ],
    paramNames: [ 'Frequency' ],
    description: 'Maximilian test patch (a sine oscillator).',
  },
];

module.exports = { patches, fixtureDir, float };
