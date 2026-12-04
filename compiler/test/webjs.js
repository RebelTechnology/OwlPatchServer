'use strict';
// Checks a web build (.min.js from web.mk, asm.js with -s WASM=0) without a browser: loads it in a
// fresh VM context the way a page would (a global `Module`), sets the patch up, feeds it a sine on
// every input and checks that the output is finite and not silent, and that the patch name and the
// expected parameter names come back. The full in-browser preview check is the compile matrix.
//
// Usage: node webjs.js FILE PATCHNAME [PARAMETER_NAME ...]

const fs = require('fs');
const vm = require('vm');

const SAMPLE_RATE = 48000;
const BLOCK = 256;
const CHANNELS = 2;

function load(src) {
  return new Promise((resolve, reject) => {
    const Module = {
      print: () => {},
      printErr: () => {},
      onRuntimeInitialized: () => resolve(Module),
      onAbort: what => reject(new Error('aborted: ' + what)),
    };
    // A page-like context: `window` makes emscripten pick its web environment.
    // TextDecoder and TextEncoder: a browser has them, and the v24.1 web builds read strings with them and time with performance.
    const ctx = { Module, console, setTimeout, clearTimeout, Math, Date, TextDecoder, TextEncoder, performance };
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.location = { href: 'http://localhost/patch.min.js' };
    ctx.document = { currentScript: { src: 'http://localhost/patch.min.js' } };
    vm.createContext(ctx);
    try {
      vm.runInContext(src, ctx, { filename: 'patch.min.js', timeout: 30000 });
    } catch (e) {
      reject(e);
      return;
    }
    setTimeout(() => reject(new Error('the runtime did not initialise within 30 s')), 30000).unref();
  });
}

// opts (all optional): { buttons: [id...] pressed before the first block, params: { pid: 0..1 }
// set before it, midi: [[status, data1, data2]...] sent before it, events: [{ block, button, value }]
// button changes made just before block `block` }. A patch that makes its own sound from an idle
// start (a synth with a gate button or a MIDI note) needs one of them to be heard.
//
// The web build's WEB_setButton calls the patch's buttonChanged() before the program vector's
// button bits are updated (they are copied in at the next block), so a patch that reads
// isButtonPressed() inside buttonChanged() (every Heavy patch) sees a press only when the button is
// set again after a block: `buttons: [1], events: [{ block: 1, button: 1, value: 1 }]`.
async function check(src, patchName, paramNames, opts) {
  opts = opts || {};
  const M = await load(src);
  const call = (name, ret, args, vals) => M.cwrap(name, ret, args).apply(null, vals);
  const status = call('WEB_setup', 'number', ['number', 'number'], [SAMPLE_RATE, BLOCK]);
  const name = call('WEB_getPatchName', 'string', [], []);
  if (name !== patchName) throw new Error('patch name "' + name + '", expected "' + patchName + '"');
  paramNames.forEach((want, pid) => {
    const got = call('WEB_getParameterName', 'string', ['number'], [pid]);
    if (got !== want) throw new Error('parameter ' + pid + ' is "' + got + '", expected "' + want + '"');
  });

  (opts.buttons || []).forEach(id => call('WEB_setButton', null, ['number', 'number'], [id, 1]));
  Object.keys(opts.params || {}).forEach(pid => call('WEB_setParameter', null, ['number', 'number'], [+pid, opts.params[pid]]));
  (opts.midi || []).forEach(m => call('WEB_processMidi', 'number', ['number', 'number', 'number', 'number'], [0, m[0], m[1], m[2]]));

  // float** in and out, as webaudio.js lays them out.
  const F = 4;
  const ins = M._malloc(CHANNELS * 4);
  const outs = M._malloc(CHANNELS * 4);
  const inBufs = [];
  const outBufs = [];
  // Pointers go in HEAP32 (as spa/public/audio-worklet/patch-processor.js writes them): the v24.1 builds
  // export HEAP32 and HEAPF32 but not HEAPU32.
  const ptrs = M.HEAP32 || M.HEAPU32;
  for (let ch = 0; ch < CHANNELS; ch++) {
    inBufs.push(M._malloc(BLOCK * F));
    outBufs.push(M._malloc(BLOCK * F));
    ptrs[(ins >> 2) + ch] = inBufs[ch];
    ptrs[(outs >> 2) + ch] = outBufs[ch];
  }
  const processBlock = M.cwrap('WEB_processBlock', null, ['number', 'number']);
  let peak = 0;
  let t = 0;
  for (let block = 0; block < 50; block++) {
    (opts.events || []).filter(e => e.block === block)
      .forEach(e => call('WEB_setButton', null, ['number', 'number'], [e.button, e.value]));
    for (let ch = 0; ch < CHANNELS; ch++) {
      for (let i = 0; i < BLOCK; i++) {
        M.HEAPF32[(inBufs[ch] >> 2) + i] = 0.5 * Math.sin(2 * Math.PI * 440 * (t + i) / SAMPLE_RATE);
      }
    }
    processBlock(ins, outs);
    for (let ch = 0; ch < CHANNELS; ch++) {
      for (let i = 0; i < BLOCK; i++) {
        const v = M.HEAPF32[(outBufs[ch] >> 2) + i];
        if (!Number.isFinite(v)) throw new Error('non-finite output sample in block ' + block);
        peak = Math.max(peak, Math.abs(v));
      }
    }
    t += BLOCK;
  }
  if (peak < 1e-4) throw new Error('the output is silent (peak ' + peak + ')');
  const names = [];
  for (let pid = 0; pid < 40; pid++) names.push(call('WEB_getParameterName', 'string', ['number'], [pid]));
  return { status, name, peak, parameterNames: names.filter(n => n) };
}

module.exports = { check };

if (require.main === module) {
  const [file, patchName, ...params] = process.argv.slice(2);
  check(fs.readFileSync(file, 'utf8'), patchName, params).then(r => {
    console.log(file + ': web build runs, patch "' + r.name + '", output peak ' + r.peak.toFixed(3));
    process.exit(0); // the emscripten runtime may keep timers alive
  }, e => {
    console.error(file + ': ' + e.message);
    process.exit(1);
  });
}
