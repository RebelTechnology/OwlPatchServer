'use strict';
// Runs a web build of a patch (Build/web/patch.js) over a fixed input, with the hardware parameters A and B
// moving from block to block, and writes the output as raw 32-bit floats, block by block, channel by channel.
// usage: node web-run.js patch.js input.f32 output.f32   (input.f32 absent: made, and written there)
// Used by web-equal.js, one process per patch: every build is a separate emscripten module.
const fs = require('fs');
const vm = require('vm');

const [file, inFile, outFile] = process.argv.slice(2);
const FS = 48000, BS = 32, BLOCKS = 200, CH = 2;

function makeInput() {
  const input = new Float32Array(BLOCKS * CH * BS);
  let seed = 12345;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return ((seed >>> 8) & 0xffff) / 32768 - 1;
  };
  for (let b = 0; b < BLOCKS; b++)
    for (let c = 0; c < CH; c++)
      for (let i = 0; i < BS; i++) {
        const t = (b * BS + i) / FS;
        input[(b * CH + c) * BS + i] = 0.6 * Math.sin(2 * Math.PI * 220 * (c + 1) * t) + 0.3 * noise();
      }
  return input;
}

process.exitCode = 1;
globalThis.require = require;
globalThis.__dirname = __dirname;
globalThis.Module = {
  print: (s) => console.log(s),
  printErr: (s) => console.error(s),
  onAbort: (what) => { console.error('web-run: abort: ' + what); },
  onRuntimeInitialized: run,
};
vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });

function run() {
  const M = globalThis.Module;
  const setup = M.cwrap('WEB_setup', 'number', ['number', 'number']);
  const process_ = M.cwrap('WEB_processBlock', 'number', ['number', 'number']);
  const setParameter = M.cwrap('WEB_setParameter', 'number', ['number', 'number']);
  const getStatus = M.cwrap('WEB_getStatus', 'string', []);
  setup(FS, BS);
  const input = fs.existsSync(inFile) ? new Float32Array(new Uint8Array(fs.readFileSync(inFile)).buffer) : makeInput();
  if (!fs.existsSync(inFile)) fs.writeFileSync(inFile, Buffer.from(input.buffer));
  const alloc = () => {
    const ptrs = M._malloc(4 * CH);
    const bufs = [];
    for (let c = 0; c < CH; c++) {
      const b = M._malloc(4 * BS);
      M.HEAP32[(ptrs >> 2) + c] = b;
      bufs.push(b);
    }
    return [ptrs, bufs];
  };
  const [ins, inBufs] = alloc();
  const [outs, outBufs] = alloc();
  const output = new Float32Array(input.length);
  for (let b = 0; b < BLOCKS; b++) {
    setParameter(0, (400 + (b * 37) % 3600) / 4096);
    setParameter(1, (4000 - (b * 53) % 3800) / 4096);
    for (let c = 0; c < CH; c++) M.HEAPF32.set(input.subarray((b * CH + c) * BS, (b * CH + c + 1) * BS), inBufs[c] >> 2);
    process_(ins, outs);
    for (let c = 0; c < CH; c++) output.set(M.HEAPF32.subarray(outBufs[c] >> 2, (outBufs[c] >> 2) + BS), (b * CH + c) * BS);
  }
  if (/error/i.test(getStatus())) { console.error('web-run: status ' + getStatus()); return; }
  fs.writeFileSync(outFile, Buffer.from(output.buffer));
  process.exitCode = 0;
}
