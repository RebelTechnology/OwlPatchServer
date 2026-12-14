'use strict';
// Reads the sources of a box from disk: its main file, named after the patch class it declares, and
// the other C++ files next to it (a box is a directory, as a patch is a set of files). A Faust box's main
// file is its .dsp, and its files are the .dsp and .lib files in the directory.

const fs = require('fs');
const path = require('path');

const SOURCE = /\.(?:h|hh|hpp|c|cc|cpp)$/;
const FAUST_SOURCE = /\.(?:dsp|lib)$/;

function readBox(mainPath) {
  const dir = path.dirname(mainPath);
  const main = path.basename(mainPath);
  if (!fs.existsSync(mainPath)) throw new Error(`box main file ${mainPath} does not exist`);
  const files = fs.readdirSync(dir)
    .filter((n) => (main.endsWith('.dsp') ? FAUST_SOURCE : SOURCE).test(n) && fs.statSync(path.join(dir, n)).isFile())
    .sort()
    .map((name) => ({ name, content: fs.readFileSync(path.join(dir, name)) }));
  return { main, files };
}

module.exports = { readBox };
