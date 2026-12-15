// For the browser checks of the Play and Compare tabs' level meter (evaluated in the page with agent-browser eval).
// window.__meterProbe.peak() makes the running patch report a peaking output (about -0.9 dBFS RMS, a peak over full
// scale) and shows the VU meter again, so the meter draws it; window.__meterProbe.colours() returns the colour of the
// peaking output bar's pixels at each given fraction of the -60..0 dBFS scale, as 'green', 'yellow', 'orange', 'red'
// or the raw rgb.
(() => {
  const PEAKING = { peak: { in: [0.1, 0.1], out: [1.2, 0.9] }, rms: { in: [0.05, 0.05], out: [0.9, 0.5] } };
  const NAMES = { '34,197,94': 'green', '234,179,8': 'yellow', '249,115,22': 'orange', '239,68,68': 'red' };
  // the canvas' layout, as PlayDisplays draws it: a 300 x 100 canvas, the scale 30 wide at the left, 4 px between
  // bars, 14 px between the input and the output group, bars 40 wide, 12 px of labels below and 2 above
  const OUT_CH0_X = 30 + 2 * (40 + 4) + (14 - 4);
  const TOP = 2;
  const BAR_H = 100 - 12 - TOP;
  window.__meterProbe = {
    peak() {
      const audio = window.__owlPatchAudio;
      if (!audio) return 'no patch audio';
      if (!audio.__realOnMeter) {
        audio.__realOnMeter = audio.onMeter;
        audio.onMeter = (cb) => {
          const stop = audio.__realOnMeter(() => {}); // the worklet's own readings are dropped
          const timer = setInterval(() => cb(PEAKING), 30);
          return () => { clearInterval(timer); stop(); };
        };
      }
      // the display subscribes when it is shown: show the scope and then the VU meter again
      document.querySelector('.play-scope-select').click();
      return 'ok';
    },
    show() { document.querySelector('.play-meter-select').click(); },
    colours(fractions) {
      const canvas = document.querySelector('.play-display canvas');
      const ctx = canvas.getContext('2d');
      return fractions.map((f) => {
        const y = Math.round(TOP + (1 - f) * BAR_H);
        const d = ctx.getImageData(OUT_CH0_X + 20, y, 1, 1).data;
        const key = d[0] + ',' + d[1] + ',' + d[2];
        return NAMES[key] || key;
      });
    },
  };
  return 'probe ready';
})()
