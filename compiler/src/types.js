'use strict';
// One entry per compilation type (the API's `compilationType`). Each says which file extensions it
// accepts, which may be the main file, and how to turn a validated request into make variables.
// Only `cpp` is wired so far; the others answer 501 until PH3 adds them (patch-builder.php shows
// what each needs: FAUST=, HEAVY= with a token, SOUL= and SOULFILE=, GEN=, MAXIMILIAN=).

const { baseName } = require('./names');

const CPP_EXTENSIONS = ['h', 'hh', 'hpp', 'c', 'cc', 'cpp'];

const types = {
  cpp: {
    implemented: true,
    extensions: CPP_EXTENSIONS,
    mainExtensions: ['hpp', 'h', 'cpp'],
    // The main file declares class <basename> and is #included by registerpatch.h, as in
    // patch-builder.php.
    makeVars(main) {
      return ['PATCHFILE=' + main, 'PATCHCLASS=' + baseName(main)];
    },
  },
  faust: { implemented: false },
  pd: { implemented: false },
  heavy: { implemented: false },
  gen: { implemented: false },
  soul: { implemented: false },
  maximilian: { implemented: false },
};

// Make targets and the files they leave in $BUILD, by output.
//
// web.mk minifies with Tools/node_modules/uglify-js, which the published OwlProgram image does not
// install (the live server had it). The image's emscripten ships terser, whose CLI takes the same
// `-o OUT IN` and, without -c/-m, does the same whitespace-only minification; `vars` points
// web.mk's UGLIFYJS at it (a command-line make variable overrides web.mk's assignment).
const targets = {
  sysex: { make: 'sysex', file: 'patch.syx', vars: () => [] },
  web: { make: 'minify', file: 'web/patch.min.js', vars: cfg => ['UGLIFYJS=' + cfg.minifier] },
};

module.exports = { types, targets };
