#!/usr/bin/env node
'use strict';
// The composition compiler: a composition descriptor and the sources of its boxes in, one OWL patch out.
// See docs/compiler.md.

const fs = require('fs');
const path = require('path');
const { generate, CompositionError } = require('../src/generate');
const { readBox } = require('../src/boxes');
const { build, TARGETS } = require('../src/build');
const faust = require('../src/faust');
const { mergeBoxErrors } = require('../src/diagnostics');

// Written to the output directory when a build fails on errors in the boxes' sources: [{ box, errors }].
const BOX_ERRORS_FILE = 'box-errors.json';

const USAGE = `usage: compose.js generate|build <descriptor.json> --box <id>=<ClassName.hpp> ... --out <dir> [options]

  generate   write the host patch and the boxes' sources, ready for OwlProgram's build, to <dir>/src
  build      generate, then build for each target in a toolchain container (docker)

options:
  --box ID=FILE    the main file of box ID: for a C++ box <ClassName>.hpp, named after its patch class, and the
                   other C++ files in its directory; for a Faust box <Name>.dsp, and the .dsp and .lib files in
                   its directory. One --box for every box of the descriptor's chain.
  --out DIR        where the sources, builds and logs go
  --name NAME      the patch's name (default: the descriptor's file name)
  --image PLATFORM=IMAGE   the OwlProgram toolchain image that builds PLATFORM (OWL2 or OWL3); repeatable.
                   Faust boxes are translated with the first image, so generate needs one for them.
  build only:
  --target LIST    comma separated: OWL2, OWL3, web (default: every platform given an image, and web)
  --owlprogram DIR an OwlProgram checkout whose build files go over the image's /owl
  --timeout S      seconds a build may take (default 600)
  --local DIR      build with the toolchain this process runs in, an OwlProgram tree at DIR with the files a
                   composition needs already in it (the compiler service's image), not in a container; needs no
                   --image, builds OWL platform DIR was built for, named by --platform
  --platform P     with --local: OWL2 or OWL3, the platform the libraries in DIR are built for (default OWL2)
`;

function fail(message) {
  process.stderr.write(`compose: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { box: [], image: {}, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--box') args.box.push(value());
    else if (a === '--out') args.out = value();
    else if (a === '--name') args.name = value();
    else if (a === '--target') args.target = value().split(',');
    else if (a === '--owlprogram') args.owlprogram = value();
    else if (a === '--timeout') args.timeout = Number(value());
    else if (a === '--local') args.local = value();
    else if (a === '--platform') args.platform = value();
    else if (a === '--image') {
      const m = /^(OWL2|OWL3)=(.+)$/.exec(value());
      if (!m) fail('--image needs PLATFORM=IMAGE, with PLATFORM OWL2 or OWL3');
      args.image[m[1]] = m[2];
    } else if (a.startsWith('--')) fail(`unknown option ${a}\n${USAGE}`);
    else args.positional.push(a);
  }
  return args;
}

function patchName(args, descriptorPath) {
  const name = args.name || path.basename(descriptorPath).replace(/\.json$/, '');
  return name.replace(/[^A-Za-z0-9_.+-]/g, '_').slice(0, 23) || 'Composition';
}

// Faust boxes are translated to C++ by faust, which the toolchain image has. Boxes the descriptor does not
// describe well enough to translate are left to generate(), which says what is wrong.
function translateFaust(descriptor, boxes, args) {
  const chain = descriptor && Array.isArray(descriptor.chain) ? descriptor.chain : [];
  const todo = chain
    .filter((b) => b && b.language === 'faust' && typeof b.id === 'string' && boxes[b.id] && /^[A-Za-z_][A-Za-z0-9_]*\.dsp$/.test(boxes[b.id].main))
    .map((b) => ({ id: b.id, main: boxes[b.id].main, base: boxes[b.id].main.replace(/\.dsp$/, ''), files: boxes[b.id].files }));
  if (todo.length === 0) return undefined;
  const image = args.image.OWL2 || args.image.OWL3;
  if (!image && !args.local) fail('a Faust box is translated with faust in the toolchain image: give --image OWL2=IMAGE or --image OWL3=IMAGE');
  const result = faust.translate({ boxes: todo, image, owlprogram: args.owlprogram, local: args.local ? { owlDir: args.local } : undefined });
  if (result.errors.length) fail(`cannot build the Faust boxes:\n  ${result.errors.join('\n').replace(/\n/g, '\n  ')}`);
  return result;
}

function main(argv) {
  const [command] = argv;
  const args = parseArgs(argv.slice(1));
  if (!['generate', 'build'].includes(command) || args.positional.length !== 1 || !args.out) fail(USAGE);
  const descriptorPath = args.positional[0];
  let descriptor;
  try {
    descriptor = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
  } catch (e) {
    fail(`cannot read the descriptor ${descriptorPath}: ${e.message}`);
  }
  const boxes = {};
  for (const spec of args.box) {
    const m = /^([^=]+)=(.+)$/.exec(spec);
    if (!m) fail(`--box needs ID=FILE, got "${spec}"`);
    if (boxes[m[1]]) fail(`box "${m[1]}" is given twice`);
    try {
      boxes[m[1]] = readBox(m[2]);
    } catch (e) {
      fail(e.message);
    }
  }
  const translated = translateFaust(descriptor, boxes, args);
  let generated;
  try {
    generated = generate({ descriptor, boxes, translated });
  } catch (e) {
    if (!(e instanceof CompositionError)) throw e;
    fail(`cannot build ${descriptorPath}:\n  ${e.errors.join('\n  ')}`);
  }
  const src = path.join(args.out, 'src');
  fs.rmSync(src, { recursive: true, force: true });
  fs.mkdirSync(src, { recursive: true });
  for (const f of generated.files) fs.writeFileSync(path.join(src, f.name), f.content);
  console.log(`wrote ${generated.files.length} files to ${src}`);
  if (command === 'generate') return 0;

  const name = patchName(args, descriptorPath);
  if (args.local) {
    const platform = args.platform || 'OWL2';
    if (!['OWL2', 'OWL3'].includes(platform)) fail('--platform is OWL2 or OWL3');
    args.image = { [platform]: 'local' };
  }
  const platforms = Object.keys(args.image);
  const targets = args.target || platforms.concat('web');
  if (platforms.length === 0) fail('build needs a toolchain image: --image OWL2=IMAGE and/or --image OWL3=IMAGE');
  let status = 0;
  const failures = [];
  for (const target of targets) {
    if (!TARGETS[target]) fail(`unknown target ${target} (OWL2, OWL3 or web)`);
    const platform = target === 'web' ? platforms[0] : target;
    if (!args.image[platform]) fail(`no --image for ${target}`);
    const r = build({
      generated, name, target, image: args.image[platform], makePlatform: platform,
      outDir: path.join(args.out, 'build'), owlprogram: args.owlprogram, timeoutS: args.timeout,
      local: args.local ? { owlDir: args.local } : undefined,
    });
    if (r.ok) {
      console.log(r.summary);
    } else {
      process.stderr.write(`${target}: ${r.error}\n`);
      failures.push(r.boxErrors || []);
      status = 1;
    }
  }
  const failed = mergeBoxErrors(failures);
  if (failed.length) fs.writeFileSync(path.join(args.out, BOX_ERRORS_FILE), JSON.stringify(failed));
  return status;
}

process.exitCode = main(process.argv.slice(2));
