'use strict';
// Runs web builds of two single-box compositions and of the two boxes chained in one composition over the
// same fixed input and compares the samples: the chain must give exactly what the two give one after the other.
// usage: node web-equal.js first/patch.js second/patch.js chained/patch.js workdir
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [first, second, chained, work] = process.argv.slice(2);
fs.mkdirSync(work, { recursive: true });
const runner = path.join(__dirname, 'web-run.js');
const f = (n) => path.join(work, n);
function run(patch, input, output) {
  const r = spawnSync(process.execPath, [runner, patch, input, output], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`web-run ${patch} failed:\n${r.stdout}${r.stderr}`);
    process.exit(1);
  }
}
fs.rmSync(f('input.f32'), { force: true });
run(first, f('input.f32'), f('middle.f32'));
run(second, f('middle.f32'), f('sequential.f32'));
run(chained, f('input.f32'), f('chained.f32'));
const a = fs.readFileSync(f('sequential.f32'));
const b = fs.readFileSync(f('chained.f32'));
const input = fs.readFileSync(f('input.f32'));
if (!a.equals(b)) {
  console.error('web-equal FAIL: the chained composition differs from the two patches one after the other');
  process.exit(1);
}
if (a.equals(input)) {
  console.error('web-equal FAIL: the output equals the input, the fx did nothing');
  process.exit(1);
}
console.log(`web-equal OK: ${a.length / 4} samples, the chained composition equals the two patches one after the other`);
