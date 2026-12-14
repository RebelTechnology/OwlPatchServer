#!/usr/bin/env node
'use strict';
// The composition compiler: a composition descriptor and the sources of its boxes in, one OWL patch out.
// See docs/compiler.md.

const fs = require('fs');
const path = require('path');
const { generate, CompositionError } = require('../src/generate');
const { readBox } = require('../src/boxes');
const { build, TARGETS } = require('../src/build');

const USAGE = `usage: compose.js generate|build <descriptor.json> --box <id>=<ClassName.hpp> ... --out <dir> [options]

  generate   write the host patch and the boxes' sources, ready for OwlProgram's build, to <dir>/src
  build      generate, then build for each target in a toolchain container (docker)

options:
  --box ID=FILE    the main file of box ID, named after its patch class; the other C++ files in its
                   directory are the box's too. One --box for every box of the descriptor's chain.
  --out DIR        where the sources, builds and logs go
  --name NAME      the patch's name (default: the descriptor's file name)
  build only:
  --image PLATFORM=IMAGE   the OwlProgram toolchain image that builds PLATFORM (OWL2 or OWL3); repeatable
  --target LIST    comma separated: OWL2, OWL3, web (default: every platform given an image, and web)
  --owlprogram DIR an OwlProgram checkout whose build files go over the image's /owl
  --timeout S      seconds a build may take (default 600)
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
  let generated;
  try {
    generated = generate({ descriptor, boxes });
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
  const platforms = Object.keys(args.image);
  const targets = args.target || platforms.concat('web');
  if (platforms.length === 0) fail('build needs a toolchain image: --image OWL2=IMAGE and/or --image OWL3=IMAGE');
  let status = 0;
  for (const target of targets) {
    if (!TARGETS[target]) fail(`unknown target ${target} (OWL2, OWL3 or web)`);
    const platform = target === 'web' ? platforms[0] : target;
    if (!args.image[platform]) fail(`no --image for ${target}`);
    const r = build({
      generated, name, target, image: args.image[platform], makePlatform: platform,
      outDir: path.join(args.out, 'build'), owlprogram: args.owlprogram, timeoutS: args.timeout,
    });
    if (r.ok) {
      console.log(r.summary);
    } else {
      process.stderr.write(`${target}: ${r.error}\n`);
      status = 1;
    }
  }
  return status;
}

process.exitCode = main(process.argv.slice(2));
