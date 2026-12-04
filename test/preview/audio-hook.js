// Browser-side audio hook for the preview check (ci/full.d/73-preview.sh). Injected with
// agent-browser `eval` on a fresh page BEFORE the SPA's Play tab "Enable sound" button is pressed. The
// SPA's preview (spa/src/lib/webAudio.js) runs the web build through a ScriptProcessorNode whose
// onaudioprocess fills the output buffer, then connects it to the AudioContext destination.
//
// The hook taps that graph with an AnalyserNode without disturbing it: it wraps
// AudioNode.prototype.connect so that, whenever a node is connected to the context destination, the
// same node is also connected to a fresh AnalyserNode, and a timer reads that analyser's
// time-domain samples into window.__previewAudio:
//   { blocks, peak, finite } — polls taken, the largest |sample| seen, whether every sample was
// finite. The check waits for blocks to advance and for a non-zero finite peak, i.e. the build
// started and produced finite, non-silent audio. Using connect + AnalyserNode (rather than
// overriding onaudioprocess, which lives on the ScriptProcessorNode prototype and cannot be
// intercepted per instance) measures the SPA's real rendered output.
(function () {
  if (window.__previewAudioHooked) return;
  window.__previewAudioHooked = true;
  var stats = window.__previewAudio = { blocks: 0, peak: 0, finite: true, taps: 0 };

  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  var AudioNode = window.AudioNode;
  if (!AudioNode || !AudioNode.prototype || !AudioNode.prototype.connect) return;

  var buf = new Float32Array(2048);
  function poll(analyser) {
    try {
      if (analyser.getFloatTimeDomainData) analyser.getFloatTimeDomainData(buf);
      else return;
      for (var i = 0; i < buf.length; i++) {
        var v = buf[i];
        var a = v < 0 ? -v : v;
        if (a !== a || a === Infinity) stats.finite = false;
        else if (a > stats.peak) stats.peak = a;
      }
      stats.blocks++;
    } catch (e) { /* ignore a poll we could not read */ }
  }

  var origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest) {
    var ret = origConnect.apply(this, arguments);
    try {
      // When a node reaches the speakers, tap it with an analyser and poll it on a timer.
      var ctx = this.context;
      if (ctx && dest === ctx.destination && !this.__previewTapped) {
        this.__previewTapped = true;
        var analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        origConnect.call(this, analyser);
        stats.taps++;
        var timer = setInterval(function () { poll(analyser); }, 20);
        // Stop polling if the context goes away.
        if (ctx.addEventListener) ctx.addEventListener('statechange', function () {
          if (ctx.state === 'closed') clearInterval(timer);
        });
      }
    } catch (e) { /* leave the real graph untouched */ }
    return ret;
  };
})();
