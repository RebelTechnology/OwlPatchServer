// SYNTHETIC test build, not compiled by OwlProgram. See test/fixtures/synthetic/README.md.
//
// Stands in for an Emscripten web build (/api/builds/<id>?format=js) so the SPA's preview
// (src/lib/webAudio.js) can be exercised offline. It provides the Module an Emscripten build
// defines (Module.cwrap, Module._malloc, Module.HEAP32, Module.HEAPF32) and the WEB_* functions OwlProgram's
// web target exports. It stands in for Synthetic Pd Delay, the second web patch for the A/B compare
// checks, and sounds unlike Synthetic Gain: a 220 Hz tone added to its input, with a tremolo whose rate is
// parameter A (Time) and whose depth is parameter B.
//
// It runs inside the AudioWorklet (lib/webAudio, public/audio-worklet/patch-processor.js), which
// evaluates it with a fake `window`; the processor counts blocks and the output peak itself, and
// the checks read them from window.__owlPatchAudio.stats.
(function () {
  var heap = new ArrayBuffer(4 * 1024 * 1024);
  var HEAP32 = new Int32Array(heap);
  var HEAPF32 = new Float32Array(heap);

  var next = 64;
  function malloc(bytes) {
    var p = next;
    next += (bytes + 15) & ~15;
    if (next > heap.byteLength) throw new Error('synthetic build: out of memory');
    return p;
  }

  var names = ['Time', 'B', 'C', 'D', 'E'];
  var params = [0.5, 0.5, 0.5, 0.5, 0.5];
  var sampleRate = 48000;
  var blockSize = 0;
  var phase = 0;
  var lfo0 = 0;
  var buttons = 0;
  var stats = { setup: false, blocks: 0, peak: 0, finite: true };

  var fns = {
    WEB_setup: function (fs, bs) { sampleRate = fs; blockSize = bs; stats.setup = true; return 0; },
    WEB_processBlock: function (ins, outs) {
      var step = 2 * Math.PI * 220 / sampleRate;
      var lfoStep = 2 * Math.PI * (0.5 + 10 * params[0]) / sampleRate;
      var startPhase = phase;
      var startLfo = lfo0;
      for (var ch = 0; ch < 2; ch++) {
        var inp = HEAP32[(ins >> 2) + ch] >> 2;
        var out = HEAP32[(outs >> 2) + ch] >> 2;
        var ph = startPhase;
        var lfoPhase = startLfo;
        for (var i = 0; i < blockSize; i++) {
          var lfo = 1 - params[1] * 0.5 * (1 + Math.sin(lfoPhase));
          lfoPhase += lfoStep;
          var v = HEAPF32[inp + i] + 0.25 * lfo * Math.sin(ph);
          ph += step;
          HEAPF32[out + i] = v;
          var a = Math.abs(v);
          if (a !== a || a === Infinity) stats.finite = false;
          else if (a > stats.peak) stats.peak = a;
        }
        if (ch === 1) { phase = ph % (2 * Math.PI); lfo0 = lfoPhase % (2 * Math.PI); }
      }
      stats.blocks++;
      return 0;
    },
    WEB_setParameter: function (pid, value) { params[pid] = value; return 0; },
    WEB_getParameter: function (pid) { return params[pid] || 0; },
    WEB_getPatchName: function () { return 'Synthetic Pd Delay'; },
    WEB_getParameterName: function (pid) { return names[pid] || ''; },
    WEB_getMessage: function () { return ''; },
    WEB_getStatus: function () { return 'synthetic build'; },
    WEB_setButton: function (key, value) {
      if (value) buttons |= (1 << key); else buttons &= ~(1 << key);
      return 0;
    },
    WEB_getButtons: function () { return buttons; },
    WEB_processMidi: function () { return 0; }
  };

  window.Module = {
    cwrap: function (name) {
      if (!fns[name]) throw new Error('synthetic build: no function ' + name);
      return fns[name];
    },
    _malloc: malloc,
    HEAP32: HEAP32,
    HEAPF32: HEAPF32,
    calledRun: true
  };
})();
