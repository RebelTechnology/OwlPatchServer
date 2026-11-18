'use strict';
// One entry per compilation type (the API's `compilationType`). Each says which file extensions it
// accepts, which may be the main file, how to turn a validated request into make variables, and
// which outputs a request gets by default. patch-builder.php (FAUST=, HEAVY=, SOUL= with SOULFILE=,
// GEN=, MAXIMILIAN=) and OwlProgram's Makefile are the reference.
//
// A main file's base name becomes a make variable (FAUST=<base>, HEAVY=<base>, ...) and, for C++,
// gen and soul, a C identifier, so `identifier: true` types insist on one (names.js limits file
// names to letters, digits, `_`, `.` and `-`, so nothing else can reach make or a shell).

const { baseName, extension } = require('./names');

const CPP_EXTENSIONS = ['h', 'hh', 'hpp', 'c', 'cc', 'cpp'];
const HEAVY_EXTENSIONS = ['pd'];

const SYSEX_WEB = ['sysex', 'web'];

// SOUL source with comments and string literals blanked, so neither can hold a [[ main ]].
function soulCode(text) {
  return text.replace(/\/\*[\s\S]*?(\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?/g, ' ');
}

// The name of the first processor or graph annotated `main` (`[[ main ]]`, `[[ main: true, ... ]]`)
// in the SOUL main file or, for a .soulpatch, in the uploaded .soul files its `source` names;
// null when none is marked. A processor or graph may take parameters before its annotation.
const SOUL_DECL = /\b(?:processor|graph)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)\s*)?\[\[([^\]]*)\]\]/g;

function soulMainClass(main, files) {
  const byName = {};
  files.forEach(f => { byName[f.name] = f.content.toString('utf8'); });
  let sources = [main];
  if (extension(main) === 'soulpatch') {
    let manifest;
    try { manifest = JSON.parse(byName[main]); } catch (e) { manifest = null; }
    const patch = manifest && typeof manifest === 'object' && manifest.soulPatchV1;
    const src = patch && typeof patch === 'object' ? patch.source : null;
    sources = (Array.isArray(src) ? src : [src]).filter(n => typeof n === 'string');
  }
  for (const name of sources) {
    if (typeof byName[name] !== 'string' || extension(name) !== 'soul') continue;
    const code = soulCode(byName[name]);
    let m;
    SOUL_DECL.lastIndex = 0;
    while ((m = SOUL_DECL.exec(code)) !== null) {
      const isMain = m[2].split(',').some(a => /^\s*main\s*(:\s*true\s*)?$/.test(a));
      if (isMain) return m[1];
    }
  }
  return null;
}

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
    // soul.mk generates $(SOULHPP) from $(SOULFILE) and writes `#define SOULPATCH $(SOULCLASS)`,
    // the class `soul generate --cpp` names after the processor or graph marked [[ main ]]. The
    // Makefile defaults SOULCLASS to SOUL, the main file's base name, as patch-builder.php relied
    // on; a file whose main graph has another name then does not build. So SOULCLASS is the
    // [[ main ]] name read from the source (request.js checks it is an identifier), and make's
    // default when the source marks none.
    mainClass: soulMainClass,
    makeVars(main, job) {
      const vars = ['SOUL=' + baseName(main), 'SOULFILE=' + main];
      return job && job.mainClass ? vars.concat('SOULCLASS=' + job.mainClass) : vars;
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
