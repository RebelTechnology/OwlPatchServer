import React, { useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { fftMagnitudes } from 'lib/fft';
import MinusButton from 'components/MinusButton/MinusButton';

// The Play tab's displays: VU meter, audio scope and frequency graph. One is shown at a time, and a
// click on it (or on its title) steps to the next. A display that is not shown is not mounted: it
// draws nothing, has no requestAnimationFrame pending, and has dropped its worklet subscription
// (the worklet only measures and sends meter and scope data while something is subscribed).
//
// To the right of the display stand, one above the other, a minus and the selector (the title of the display, which
// steps to the next). The minus collapses the display: nothing is mounted for it (no canvas, no frame, no worklet
// subscription), so no meter, scope or FFT work is done until it is restored. The Play tab uses the same minus for the
// audio player to the left of the display too, so it holds the collapsed state (collapsed, onMinimise); without them
// the display keeps the state itself.
//
// Each canvas counts its draws in data-draws and records the strongest value it drew in
// data-signal, for the browser checks.

export const WIDTH = 300;
export const HEIGHT = 100;
const ORANGE = '#ed7800';
const LIGHT = '#e19758';
const GREY = '#676565';
const BACKGROUND = '#231f20';
const GRID = '#444';

const dbToFraction = db => Math.max(0, Math.min(1, (db + 60) / 60)); // -60 dB .. 0 dB

// Vertical bars, one per input and output channel (as many as the meter data has: one for a mono
// patch, two for stereo). Each bar shows the peak (grey) behind the RMS level (coloured), on a
// -60 dB to 0 dB scale drawn at the left. Returns the strongest peak.
const SCALE_W = 30;
const LABEL_H = 12;
const GAP = 4;
const GROUP_GAP = 14;
const DB_MARKS = [0, -20, -40, -60];

export const drawMeter = (ctx, meter) => {
  const w = WIDTH;
  const h = HEIGHT;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  const groups = [['in', 'In'], ['out', 'Out']].map(([io, name]) => ({
    io, name,
    channels: Math.max(1, Math.min(2, (meter.peak[io] || []).length)),
  }));
  const top = 2;
  const barH = h - LABEL_H - top;
  const bars = groups.reduce((n, g) => n + g.channels, 0);
  const free = w - SCALE_W - GROUP_GAP * (groups.length - 1) - GAP * (bars - groups.length);
  const barW = Math.min(40, free / bars);
  if(ctx.fillText){
    ctx.font = '9px sans-serif';
  }
  ctx.strokeStyle = GRID;
  DB_MARKS.forEach(db => {
    const y = top + (1 - dbToFraction(db)) * barH;
    ctx.beginPath();
    ctx.moveTo(SCALE_W - 4, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if(ctx.fillText){
      ctx.fillStyle = LIGHT;
      ctx.fillText(String(db), 0, Math.min(y + 8, top + barH));
    }
  });
  let strongest = 0;
  let x = SCALE_W;
  groups.forEach(g => {
    const x0 = x;
    for(let ch = 0; ch < g.channels; ch++){
      const peak = (meter.peak[g.io] || [])[ch] || 0;
      const rms = (meter.rms[g.io] || [])[ch] || 0;
      strongest = Math.max(strongest, peak);
      const peakH = dbToFraction(20 * Math.log10(peak || 1e-6)) * barH;
      const rmsH = dbToFraction(20 * Math.log10(rms || 1e-6)) * barH;
      ctx.fillStyle = GREY;
      ctx.fillRect(x, top + barH - peakH, barW, peakH);
      ctx.fillStyle = peak >= 0.99 ? '#c00' : (g.io === 'out' ? ORANGE : LIGHT);
      ctx.fillRect(x, top + barH - rmsH, barW, rmsH);
      x += barW + GAP;
    }
    x += GROUP_GAP - GAP;
    if(ctx.fillText){
      ctx.fillStyle = LIGHT;
      ctx.fillText(g.name, x0, h - 2);
    }
  });
  return strongest;
};

export const drawScope = (ctx, scope) => {
  const w = WIDTH;
  const h = HEIGHT;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();
  let strongest = 0;
  (scope.samples || []).forEach((block, c) => {
    ctx.strokeStyle = c === 0 ? ORANGE : LIGHT;
    ctx.beginPath();
    const n = block.length;
    for(let x = 0; x < w; x++){
      const v = block[Math.floor(x * n / w)] || 0;
      strongest = Math.max(strongest, Math.abs(v));
      const y = h / 2 - v * h / 2;
      if(x === 0){
        ctx.moveTo(x, y);
      }else{
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  });
  return strongest;
};

// Left and right averaged, magnitudes in dB on a log frequency axis, 20 Hz to Nyquist.
export const drawSpectrum = (ctx, scope) => {
  const w = WIDTH;
  const h = HEIGHT;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  const blocks = scope.samples || [];
  if(!blocks.length){
    return 0;
  }
  const n = blocks[0].length;
  const mono = new Float32Array(n);
  blocks.forEach(b => { for(let i = 0; i < n; i++){ mono[i] += b[i] / blocks.length; } });
  const mags = fftMagnitudes(mono);
  const binHz = scope.sampleRate / n;
  const fMin = 20;
  const fMax = scope.sampleRate / 2;
  ctx.fillStyle = ORANGE;
  let strongest = 0;
  for(let x = 0; x < w; x++){
    const f0 = fMin * Math.pow(fMax / fMin, x / w);
    const f1 = fMin * Math.pow(fMax / fMin, (x + 1) / w);
    const k0 = Math.max(1, Math.floor(f0 / binHz));
    const k1 = Math.min(mags.length - 1, Math.max(k0, Math.floor(f1 / binHz)));
    let m = 0;
    for(let k = k0; k <= k1; k++){
      m = Math.max(m, mags[k]);
    }
    strongest = Math.max(strongest, m);
    const bh = dbToFraction(20 * Math.log10(m || 1e-6)) * h;
    ctx.fillRect(x, h - bh, 1, bh);
  }
  return strongest;
};

// One display: a button with its title that steps to the next display, and the canvas, which does
// the same when clicked. subscribe(cb) returns an unsubscribe function; draw(ctx, data) returns the
// strongest value drawn. Only the display shown is mounted: a display that is not shown has no
// canvas, no frame pending and no subscription, so the worklet is told to stop measuring for it.
export const MINIMISE_LABEL = 'Minimise the audio player and the meter';
export const RESTORE_LABEL = 'Restore the audio player and the meter';

export const Display = ({ id, title, instance, subscribe, draw, onNext, collapsed, onMinimise }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    if(!instance || collapsed){
      return undefined;
    }
    let latest = null;
    let frame = null;
    const paint = () => {
      frame = null;
      const canvas = canvasRef.current;
      const ctx = canvas && canvas.getContext && canvas.getContext('2d');
      if(!ctx || !latest){
        return;
      }
      const strongest = draw(ctx, latest);
      canvas.dataset.draws = String((Number(canvas.dataset.draws) || 0) + 1);
      canvas.dataset.signal = String(Math.max(Number(canvas.dataset.signal) || 0, strongest));
    };
    // One frame at most per data message; no loop while nothing arrives.
    const unsubscribe = subscribe(instance, data => {
      latest = data;
      if(frame === null){
        frame = window.requestAnimationFrame(paint);
      }
    });
    return () => {
      unsubscribe();
      if(frame !== null){
        window.cancelAnimationFrame(frame);
      }
    };
  }, [instance, subscribe, draw, collapsed]);

  return (
    <div className="play-display" id={id}>
      { !collapsed && <canvas
        id={id + '-canvas'}
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        aria-label={title}
        onClick={onNext}
        style={{display: 'block', cursor: 'pointer', maxWidth: '100%', minWidth: 0, height: 'auto', flex: '0 1 auto'}} /> }
      <div className="play-display-side">
        <MinusButton
          className="play-display-minimise"
          collapsed={!!collapsed}
          minimiseLabel={MINIMISE_LABEL}
          restoreLabel={RESTORE_LABEL}
          controls={id + '-canvas'}
          onClick={onMinimise} />
        <button
          type="button"
          className="play-display-toggle"
          title="Click to show the next display"
          aria-controls={id + '-canvas'}
          onClick={onNext}>
          {title}
        </button>
      </div>
    </div>
  );
};

Display.propTypes = {
  id: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  instance: PropTypes.object,
  subscribe: PropTypes.func.isRequired,
  draw: PropTypes.func.isRequired,
  onNext: PropTypes.func.isRequired,
  collapsed: PropTypes.bool,
  onMinimise: PropTypes.func,
};

const subscribeMeter = (instance, cb) => instance.onMeter(cb);
const subscribeScope = (instance, cb) => instance.onScope(cb);

export const DISPLAYS = [
  { id: 'play-meter', title: 'VU meter', subscribe: subscribeMeter, draw: drawMeter },
  { id: 'play-scope', title: 'Scope', subscribe: subscribeScope, draw: drawScope },
  { id: 'play-spectrum', title: 'Frequency', subscribe: subscribeScope, draw: drawSpectrum },
];

const PlayDisplays = ({ instance, collapsed: collapsedProp, onMinimise }) => {
  const [index, setIndex] = useState(0);
  const [ownCollapsed, setOwnCollapsed] = useState(false);
  const controlled = collapsedProp !== undefined;
  const collapsed = controlled ? !!collapsedProp : ownCollapsed;
  const minimise = () => (controlled ? onMinimise && onMinimise() : setOwnCollapsed(c => !c));
  const next = () => setIndex(i => (i + 1) % DISPLAYS.length);
  const d = DISPLAYS[index];
  return (
    <div className="play-displays" style={{marginBottom: 15}}>
      <Display key={d.id} {...d} instance={instance} onNext={next}
        collapsed={collapsed} onMinimise={minimise} />
    </div>
  );
};

PlayDisplays.propTypes = { instance: PropTypes.object, collapsed: PropTypes.bool, onMinimise: PropTypes.func };

export default PlayDisplays;
