'use strict';
// Matrix B's table (fixtures/B/patches.json) turned into compile requests, for matrix.js and the
// unit tests. Each patch: the compilation type, the name the library would show, the files in
// upload order and the main file, the parameter and button names as the API stores them
// (`parameters`, `buttons`: floats from id 0, buttons from id 80), the parameter names the web build
// must register (`webParams`), how to make it sound (`web`, see webjs.js) and, for a patch that
// cannot build for a reason of its own, `exclude`: { reason, error (a regular expression the
// failure must match), stage ("web" when it compiles but its web build fails; default the compile) };
// for one that fails only because of a bug in the pinned image, `imageBug`: { reason, error } (the
// compile must fail that way until a fixed image is pinned; README.md lists them).

const fs = require('fs');
const path = require('path');

const BDIR = path.join(__dirname, 'fixtures', 'B');

function loadB() {
  const m = JSON.parse(fs.readFileSync(path.join(BDIR, 'patches.json'), 'utf8'));
  const cases = m.patches.map(p => {
    const files = p.files.map(n => ({ name: n, content: fs.readFileSync(path.join(BDIR, p.dir, n)).toString('base64') }));
    const parameters = (p.parameters || []).map((n, i) => (n ? { id: i, name: n, io: 'input', type: 'float' } : null))
      .filter(Boolean)
      .concat((p.buttons || []).map((n, i) => ({ id: 80 + i, name: n, io: 'input', type: 'bool' })));
    const req = { name: p.name, compilationType: p.type, inputs: 2, outputs: 2, parameters, files };
    if (p.main) req.main = p.main;
    if (p.targets) req.targets = p.targets;
    const sizes = p.files.map(n => fs.statSync(path.join(BDIR, p.dir, n)).size);
    return {
      id: p.id, dir: p.dir, name: p.name, type: p.type, targets: p.targets, paramNames: p.webParams || [],
      web: p.web, exclude: p.exclude, imageBug: p.imageBug, source: p.source, paths: p.paths, req,
      bytes: sizes.reduce((s, n) => s + n, 0), largest: Math.max.apply(null, sizes),
    };
  });
  return { sources: m.sources, cases };
}

module.exports = { BDIR, loadB };
