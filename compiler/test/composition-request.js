'use strict';
// Writes a POST /compile body for a composition: node composition-request.js DESCRIPTOR.json OUT.json [targets]
//   --box ID=FILE ... (a box's main file; its directory's sources go with it)
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const boxes = {};
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--box') {
    const [id, file] = args[++i].split('=');
    const dir = path.dirname(file);
    const faust = file.endsWith('.dsp');
    const files = fs.readdirSync(dir)
      .filter((n) => (faust ? /\.(dsp|lib)$/ : /\.(h|hh|hpp|c|cc|cpp)$/).test(n))
      .map((name) => ({ name, content: fs.readFileSync(path.join(dir, name)).toString('base64') }));
    boxes[id] = { main: path.basename(file), files };
  } else rest.push(args[i]);
}
const [descriptor, out, targets] = rest;
const body = { name: 'Composition', compilationType: 'composition', descriptor: JSON.parse(fs.readFileSync(descriptor, 'utf8')), boxes };
if (targets) body.targets = targets.split(',');
fs.writeFileSync(out, JSON.stringify(body));
