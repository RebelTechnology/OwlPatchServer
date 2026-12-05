// AudioWorklet processor that runs a compiled OWL web patch (the Emscripten build the API serves as
// /api/builds/<id>?format=js) off the main thread. Loaded with audioContext.audioWorklet.addModule()
// by src/lib/webAudio.js, which is the only caller; the message protocol is described there.
//
// Plain script, no imports: the AudioWorkletGlobalScope has no fetch, no importScripts and no DOM,
// so the page fetches the patch source and posts it here as text ({ type: 'load', source }), and the
// processor evaluates it with a `Module` and a minimal window/self/document/location, which makes
// Emscripten pick its web environment. The patch's WEB_* functions are the ones OwlProgram's web
// target exports (see compiler/test/webjs.js).

/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

// The AudioWorkletGlobalScope has no TextDecoder, TextEncoder or performance, and the web builds of
// OwlProgram v24.1 use them unconditionally (to read and write strings, and for time). Minimal UTF-8
// versions, defined only where the scope lacks them.
if (typeof globalThis.TextDecoder === 'undefined') {
  globalThis.TextDecoder = class TextDecoder {
    decode(bytes) {
      if (!bytes) return '';
      const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer || bytes);
      let out = '';
      for (let i = 0; i < b.length;) {
        let c = b[i++];
        if (c >= 0xf0) c = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
        else if (c >= 0xe0) c = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
        else if (c >= 0xc0) c = ((c & 31) << 6) | (b[i++] & 63);
        out += String.fromCodePoint(c);
      }
      return out;
    }
  };
}
if (typeof globalThis.TextEncoder === 'undefined') {
  globalThis.TextEncoder = class TextEncoder {
    encode(str) {
      const out = [];
      for (const ch of String(str || '')) {
        const c = ch.codePointAt(0);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return new Uint8Array(out);
    }
  };
}
if (typeof globalThis.performance === 'undefined') {
  globalThis.performance = { now: () => currentTime * 1000 };
}

// Frames between two 'state' messages (buttons, parameters, message, counters): about 11 a second.
const STATE_INTERVAL = 4096;
// Frames between two 'meter' messages, and the frames of audio each 'scope' block holds.
const METER_INTERVAL = 1024;
const SCOPE_FRAMES = 1024;
const CHANNELS = 2;
const PARAMETER_NAMES = 5;

class PatchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.blockSize = opts.blockSize || 128;
    this.module = null;
    this.fn = null;
    this.ins = 0;
    this.outs = 0;
    this.inBufs = [];
    this.outBufs = [];
    this.blocks = 0;
    this.peak = 0;
    this.finite = true;
    this.sinceState = 0;
    this.sinceMeter = 0;
    this.meter = null; // { samples: bool } once the page subscribes
    this.meterPeak = [0, 0, 0, 0]; // input L R, output L R
    this.meterSquares = [0, 0, 0, 0];
    this.meterFrames = 0;
    this.scope = [new Float32Array(SCOPE_FRAMES), new Float32Array(SCOPE_FRAMES)];
    this.scopeFill = 0;
    this.port.onmessage = e => this.onMessage(e.data || {});
  }

  onMessage(msg) {
    try {
      switch (msg.type) {
        case 'load': this.load(msg.source); break;
        case 'param': this.fn && this.fn.setParameter(msg.id, msg.value); break;
        case 'button': this.fn && this.fn.setButton && this.fn.setButton(msg.id, msg.value); break;
        case 'midi': this.fn && this.fn.processMidi && this.fn.processMidi(0, msg.status, msg.d1, msg.d2); break;
        case 'meter':
          this.meter = msg.enable ? { samples: !!msg.samples } : null;
          this.scopeFill = 0;
          this.sinceMeter = 0;
          break;
        case 'state': this.postState(); break;
        default: break;
      }
    } catch (err) {
      this.port.postMessage({ type: 'error', message: String(err && err.message || err) });
    }
  }

  load(source) {
    const fake = {};
    fake.window = fake;
    fake.self = fake;
    fake.location = { href: 'http://localhost/patch.min.js' };
    fake.document = { currentScript: { src: fake.location.href } };
    const Module = {
      print: () => {},
      printErr: () => {},
      onRuntimeInitialized: () => {
        try {
          this.setup(fake.Module || Module, fake);
        } catch (err) {
          this.port.postMessage({ type: 'error', message: String(err && err.message || err) });
        }
      },
      onAbort: what => this.port.postMessage({ type: 'error', message: 'patch aborted: ' + what }),
    };
    fake.Module = Module;
    // eslint-disable-next-line no-new-func
    new Function('Module', 'window', 'self', 'document', 'location', source)(
      Module, fake, fake, fake.document, fake.location);
    // A build that does not call onRuntimeInitialized (it replaced Module, or ran synchronously
    // before the hook was set) is set up here when its functions are already usable.
    if (!this.module && (fake.Module || Module).calledRun) {
      this.setup(fake.Module || Module, fake);
    }
  }

  setup(M, fake) {
    if (this.module) return;
    const call = (name, ret, args) => {
      try {
        return M.cwrap(name, ret, args);
      } catch (err) {
        return null;
      }
    };
    const fn = {
      setup: call('WEB_setup', 'number', ['number', 'number']),
      processBlock: call('WEB_processBlock', 'number', ['number', 'number']),
      setParameter: call('WEB_setParameter', 'number', ['number', 'number']),
      getPatchName: call('WEB_getPatchName', 'string', []),
      getParameterName: call('WEB_getParameterName', 'string', ['number']),
      getMessage: call('WEB_getMessage', 'string', []),
      getStatus: call('WEB_getStatus', 'string', []),
      setButton: call('WEB_setButton', 'number', ['number', 'number']),
      getButtons: call('WEB_getButtons', 'number', []),
      processMidi: call('WEB_processMidi', 'number', ['number', 'number', 'number', 'number']),
      getParameter: call('WEB_getParameter', 'number', ['number']),
    };
    if (!fn.setup || !fn.processBlock || !fn.setParameter) {
      throw new Error('not an OWL web patch: WEB_setup, WEB_processBlock or WEB_setParameter missing');
    }
    this.M = M;
    this.fake = fake;
    fn.setup(sampleRate, this.blockSize);
    // float** in and out, one block-sized buffer per channel, never freed (the node lives as long
    // as the page's patch).
    const malloc = M._malloc || fake._malloc;
    this.ins = malloc(4 * CHANNELS);
    this.outs = malloc(4 * CHANNELS);
    for (let ch = 0; ch < CHANNELS; ch++) {
      this.inBufs.push(malloc(this.blockSize * 4));
      this.outBufs.push(malloc(this.blockSize * 4));
      this.heap32()[(this.ins >> 2) + ch] = this.inBufs[ch];
      this.heap32()[(this.outs >> 2) + ch] = this.outBufs[ch];
    }
    this.fn = fn;
    this.module = M;
    const names = [];
    for (let i = 0; i < PARAMETER_NAMES; i++) names.push(fn.getParameterName ? fn.getParameterName(i) : '');
    this.port.postMessage({
      type: 'ready',
      patchName: fn.getPatchName ? fn.getPatchName() : '',
      parameterNames: names,
      parameters: this.parameters(),
      sampleRate,
      blockSize: this.blockSize,
    });
  }

  // The heap views are re-read on every use: a patch that grows its memory replaces them.
  heap32() {
    const M = this.M;
    return M.HEAP32 || M.HEAPU32 || this.fake.HEAP32;
  }

  heapF32() {
    const M = this.M;
    return M.HEAPF32 || this.fake.HEAPF32;
  }

  parameters() {
    const values = [];
    for (let i = 0; i < PARAMETER_NAMES; i++) values.push(this.fn.getParameter ? this.fn.getParameter(i) : 0.5);
    return values;
  }

  postState() {
    if (!this.fn) return;
    this.port.postMessage({
      type: 'state',
      buttons: this.fn.getButtons ? this.fn.getButtons() : 0,
      parameters: this.parameters(),
      message: this.fn.getMessage ? this.fn.getMessage() : '',
      status: this.fn.getStatus ? this.fn.getStatus() : '',
      blocks: this.blocks,
      peak: this.peak,
      finite: this.finite,
    });
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (!this.fn) {
      return true; // silent until the patch is loaded
    }
    const frames = output[0].length;
    const input = inputs[0] || [];
    const bs = this.blockSize;
    // The render quantum is 128 frames; a patch set up with another block size is fed in pieces.
    for (let start = 0; start < frames; start += bs) {
      const n = Math.min(bs, frames - start);
      const f32 = this.heapF32();
      for (let ch = 0; ch < CHANNELS; ch++) {
        const dst = this.inBufs[ch] >> 2;
        const src = input[ch] || (CHANNELS > 1 && input.length === 1 ? input[0] : null);
        if (src) {
          for (let i = 0; i < n; i++) f32[dst + i] = src[start + i];
        } else {
          for (let i = 0; i < n; i++) f32[dst + i] = 0;
        }
        for (let i = n; i < bs; i++) f32[dst + i] = 0;
      }
      this.fn.processBlock(this.ins, this.outs);
      const out32 = this.heapF32();
      for (let ch = 0; ch < output.length; ch++) {
        const src = this.outBufs[Math.min(ch, CHANNELS - 1)] >> 2;
        const dst = output[ch];
        for (let i = 0; i < n; i++) {
          const v = out32[src + i];
          dst[start + i] = v;
          const a = Math.abs(v);
          if (a !== a || a === Infinity) this.finite = false;
          else if (a > this.peak) this.peak = a;
        }
      }
      this.blocks++;
    }
    if (this.meter) this.measure(input, output, frames);
    this.sinceState += frames;
    if (this.sinceState >= STATE_INTERVAL) {
      this.sinceState = 0;
      this.postState();
    }
    return true;
  }

  // Levels (peak and RMS per input and output channel) and, when asked for, blocks of output
  // samples for the audio scope and the frequency graph.
  measure(input, output, frames) {
    for (let ch = 0; ch < CHANNELS; ch++) {
      const inp = input[ch] || (input.length === 1 ? input[0] : null);
      const out = output[Math.min(ch, output.length - 1)];
      for (let i = 0; i < frames; i++) {
        const a = inp ? inp[i] : 0;
        const b = out[i];
        if (Math.abs(a) > this.meterPeak[ch]) this.meterPeak[ch] = Math.abs(a);
        if (Math.abs(b) > this.meterPeak[2 + ch]) this.meterPeak[2 + ch] = Math.abs(b);
        this.meterSquares[ch] += a * a;
        this.meterSquares[2 + ch] += b * b;
      }
      if (this.meter.samples) {
        for (let i = 0; i < frames && this.scopeFill + i < SCOPE_FRAMES; i++) {
          this.scope[ch][this.scopeFill + i] = out[i];
        }
      }
    }
    this.meterFrames += frames;
    if (this.meter.samples) this.scopeFill += frames;
    this.sinceMeter += frames;
    if (this.sinceMeter >= METER_INTERVAL) {
      const rms = this.meterSquares.map(s => Math.sqrt(s / this.meterFrames));
      this.port.postMessage({
        type: 'meter',
        peak: { in: this.meterPeak.slice(0, 2), out: this.meterPeak.slice(2) },
        rms: { in: rms.slice(0, 2), out: rms.slice(2) },
      });
      if (this.meter.samples && this.scopeFill >= SCOPE_FRAMES) {
        const blocks = this.scope.map(b => b.slice());
        this.port.postMessage({ type: 'scope', sampleRate, samples: blocks }, blocks.map(b => b.buffer));
        this.scopeFill = 0;
      }
      this.meterPeak = [0, 0, 0, 0];
      this.meterSquares = [0, 0, 0, 0];
      this.meterFrames = 0;
      this.sinceMeter = 0;
    }
  }
}

registerProcessor('owl-patch', PatchProcessor);
