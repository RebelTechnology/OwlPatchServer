'use strict';
// One entry per compilation type (the API's `compilationType`). Each says which file extensions it
// accepts, which may be the main file, how to turn a validated request into make variables, and
// which outputs a request gets by default. patch-builder.php (FAUST=, HEAVY=, SOUL= with SOULFILE=,
// GEN=, MAXIMILIAN=) and OwlProgram's Makefile are the reference.
//
// A main file's base name becomes a make variable (FAUST=<base>, HEAVY=<base>, ...) and, for C++,
// gen and soul, a C identifier, so `identifier: true` types insist on one (names.js limits file
// names to letters, digits, `_`, `.` and `-`, so nothing else can reach make or a shell).

const { baseName } = require('./names');

const CPP_EXTENSIONS = ['h', 'hh', 'hpp', 'c', 'cc', 'cpp'];
const HEAVY_EXTENSIONS = ['pd'];

const SYSEX_WEB = ['sysex', 'web'];

// Heavy (Pure Data) is the same for `pd` and `heavy`: OwlProgram's heavy.mk runs hvcc on
// <base>.pd, and the Heavy C export is built from the same sources.
const heavy = {
  implemented: true,
  extensions: HEAVY_EXTENSIONS,
  mainExtensions: ['pd'],
  identifier: false,
  defaultTargets: ['sysex', 'web', 'heavy'],
  // heavy.mk: HEAVYFILE ?= $(HEAVY).pd. No token: the service's hvcc is OwlProgram's own copy,
  // which runs locally (patch-builder.php's HEAVYTOKEN was for the old online compiler).
  makeVars(main) {
    return ['HEAVY=' + baseName(main)];
  },
};

const types = {
  cpp: {
    implemented: true,
    extensions: CPP_EXTENSIONS,
    mainExtensions: ['hpp', 'h', 'cpp'],
    identifier: true,
    defaultTargets: SYSEX_WEB,
    // The main file declares class <basename> and is #included by registerpatch.h, as in
    // patch-builder.php.
    makeVars(main) {
      return ['PATCHFILE=' + main, 'PATCHCLASS=' + baseName(main)];
    },
  },
  faust: {
    implemented: true,
    extensions: ['dsp', 'lib', 'h', 'hh', 'hpp'],
    mainExtensions: ['dsp'],
    identifier: false,
    defaultTargets: SYSEX_WEB,
    // faust.mk runs `faust` on $(FAUST).dsp into build/Source/FaustPatch.hpp.
    makeVars(main) {
      return ['FAUST=' + baseName(main)];
    },
  },
  pd: heavy,
  heavy,
  gen: {
    implemented: true,
    extensions: ['h', 'hh', 'hpp', 'cpp', 'gendsp', 'genexpr', 'maxpat', 'maxproj'],
    // The export is <name>.h and <name>.cpp; the SPA also offers .gendsp and friends as main file.
    mainExtensions: ['h', 'cpp', 'gendsp', 'genexpr', 'maxpat', 'maxproj'],
    identifier: true,
    defaultTargets: SYSEX_WEB,
    // gen.mk writes `#include "$(GEN).h"` and `namespace gen = $(GEN);`.
    makeVars(main) {
      return ['GEN=' + baseName(main)];
    },
  },
  soul: {
    implemented: true,
    extensions: ['soul', 'soulpatch', 'h', 'hpp'],
    mainExtensions: ['soul', 'soulpatch'],
    identifier: true,
    defaultTargets: SYSEX_WEB,
    // soul.mk generates $(SOULHPP) from $(SOULFILE); SOULCLASS defaults to SOUL, the graph's name.
    makeVars(main) {
      return ['SOUL=' + baseName(main), 'SOULFILE=' + main];
    },
  },
  maximilian: {
    implemented: true,
    extensions: ['h', 'hh', 'hpp', 'cpp'],
    mainExtensions: ['cpp'],
    identifier: true,
    defaultTargets: SYSEX_WEB,
    // The main file is #included into OwlProgram's MaximilianPatch class (maximilian.mk), so it
    // must not also be compiled on its own. compile.mk leaves $(MAXIMILIAN).cpp out of the files
    // it compiles but web.mk does not, so the service writes that one file to the build directory
    // (on the include path, never globbed) instead of the source directory.
    mainInBuildDir: true,
    makeVars(main) {
      return ['MAXIMILIAN=' + baseName(main)];
    },
  },
};

// Make targets and the files they leave in $BUILD, by output.
//
// web.mk minifies with Tools/node_modules/uglify-js, which the published OwlProgram image does not
// install (the live server had it). The image's emscripten ships terser, whose CLI takes the same
// `-o OUT IN` and, without -c/-m, does the same whitespace-only minification; `vars` points
// web.mk's UGLIFYJS at it (a command-line make variable overrides web.mk's assignment).
//
// `heavy` is not a make target: the Heavy C export is hvcc's own, zipped by the service (heavy.js).
const targets = {
  sysex: { make: 'sysex', file: 'patch.syx', vars: () => [] },
  web: { make: 'minify', file: 'web/patch.min.js', vars: cfg => ['UGLIFYJS=' + cfg.minifier] },
  heavy: { make: null, file: 'patch.zip', only: ['pd', 'heavy'], vars: () => [] },
};

module.exports = { types, targets };
