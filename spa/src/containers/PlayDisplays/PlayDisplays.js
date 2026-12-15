import React, { useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { fftMagnitudes } from 'lib/fft';
import { meterBands } from '../../rack/meter';
import MinusButton from 'components/MinusButton/MinusButton';
import { modeIconStyle, SIDE_COLUMN_STYLE } from 'components/MinusButton/sideIconStyle';

// The Play tab's displays: VU meter, audio scope and frequency graph. One is shown at a time, and a
// click on it (or on its title) steps to the next. A display that is not shown is not mounted: it
// draws nothing, has no requestAnimationFrame pending, and has dropped its worklet subscription
// (the worklet only measures and sends meter and scope data while something is subscribed).
//
// To the right of the display stand, one above the other, a minus and three small icons, one for each display, in the
// style of the keyboard's mode icons; the one shown is marked. The minus collapses the display: nothing is mounted for it (no canvas, no frame, no worklet
// subscription), so no meter, scope or FFT work is done until it is restored. The Play tab uses the same minus for the
// audio player to the left of the display too, so it holds the collapsed state (collapsed, onMinimise); without them
// the display keeps the state itself.
//
// Each canvas counts its draws in data-draws and records the strongest value it drew in
// data-signal, for the browser checks.

export const WIDTH = 300;
// As tall as the audio input widget beside the meter (the mini player's height in app-style.css)
export const HEIGHT = 124;
const ORANGE = '#ed7800';
const LIGHT = '#e19758';
const GREY = '#676565';
const BACKGROUND = '#231f20';
const GRID = '#444';
const LEVEL_COLOURS = { green: '#22c55e', yellow: '#eab308', orange: '#f97316', red: '#ef4444' };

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
      // The level: green, and only the part over a threshold yellow or orange, or red when the peak reached full scale
      meterBands(rmsH / barH, peak >= 0.99).forEach(b => {
        ctx.fillStyle = LEVEL_COLOURS[b.colour];
        ctx.fillRect(x, top + barH - b.to * barH, barW, (b.to - b.from) * barH);
      });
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

// The scope draws half of a block, starting at a rising zero crossing of the first channel (edge triggering), so a steady
// periodic signal stands still. The crossing is placed between samples (linear interpolation), so the start phase is the
// same on every frame. A block with no crossing in its first half is drawn from its start.
export const SCOPE_WINDOW = 0.5;

export const findTrigger = (block, last) => {
  for(let i = 1; i <= last; i++){
    if(block[i - 1] < 0 && block[i] >= 0){
      return i - 1 + (0 - block[i - 1]) / (block[i] - block[i - 1]);
    }
  }
  return null;
};

const sampleAt = (block, pos) => {
  const i = Math.floor(pos);
  const f = pos - i;
  const a = block[i] || 0;
  const b = i + 1 < block.length ? block[i + 1] : a;
  return a + (b - a) * f;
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
  const blocks = scope.samples || [];
  const n = blocks.length ? blocks[0].length : 0;
  const span = n * SCOPE_WINDOW;
  const trigger = n ? findTrigger(blocks[0], Math.floor(n - span - 1)) : null;
  const start = trigger === null ? 0 : trigger;
  blocks.forEach((block, c) => {
    ctx.strokeStyle = c === 0 ? ORANGE : LIGHT;
    ctx.beginPath();
    for(let x = 0; x < w; x++){
      const v = sampleAt(block, start + x * span / w);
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
// BANDS bands are drawn across the width, each WIDTH / BANDS pixels wide (twice as many as one per pixel).
export const BANDS = WIDTH * 2;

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
  for(let x = 0; x < BANDS; x++){
    const f0 = fMin * Math.pow(fMax / fMin, x / BANDS);
    const f1 = fMin * Math.pow(fMax / fMin, (x + 1) / BANDS);
    const k0 = Math.max(1, Math.floor(f0 / binHz));
    const k1 = Math.min(mags.length - 1, Math.max(k0, Math.floor(f1 / binHz)));
    let m = 0;
    for(let k = k0; k <= k1; k++){
      m = Math.max(m, mags[k]);
    }
    strongest = Math.max(strongest, m);
    const bh = dbToFraction(20 * Math.log10(m || 1e-6)) * h;
    ctx.fillRect(x * w / BANDS, h - bh, w / BANDS, bh);
  }
  return strongest;
};

// One display: a button with its title that steps to the next display, and the canvas, which does
// the same when clicked. subscribe(cb) returns an unsubscribe function; draw(ctx, data) returns the
// strongest value drawn. Only the display shown is mounted: a display that is not shown has no
// canvas, no frame pending and no subscription, so the worklet is told to stop measuring for it.
export const MINIMISE_LABEL = 'Minimise the audio player and the meter';
export const RESTORE_LABEL = 'Restore the audio player and the meter';

export const REST = {
  'play-meter': { peak: { in: [0, 0], out: [0, 0] }, rms: { in: [0, 0], out: [0, 0] } },
  'play-scope': { sampleRate: 48000, samples: [new Float32Array(2048), new Float32Array(2048)] },
  'play-spectrum': { sampleRate: 48000, samples: [new Float32Array(2048), new Float32Array(2048)] },
};

export const Display = ({ id, title, instance, subscribe, draw, onNext, onSelect, selected, collapsed, onMinimise, soundOn = true }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    if(collapsed){
      return undefined;
    }
    if(!instance || !soundOn){
      // No patch running, or sound off: nothing is measured. The display is drawn at rest (the meter at zero, the scope
      // and the graph clear), so it is there from the page's first view.
      const canvas = canvasRef.current;
      const ctx = canvas && canvas.getContext && canvas.getContext('2d');
      if(ctx){
        draw(ctx, REST[id]);
        canvas.dataset.draws = String((Number(canvas.dataset.draws) || 0) + 1);
      }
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
  }, [instance, subscribe, draw, collapsed, soundOn, id]);

  return (
    <div className="play-display" id={id}>
      { !collapsed && <canvas
        id={id + '-canvas'}
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        aria-label={title}
        onClick={onNext}
        style={{display: 'block', cursor: 'pointer', maxWidth: '100%', minWidth: 0, height: HEIGHT, flex: '0 1 auto', borderRadius: 4}} /> }
      <div className="play-display-side" role="group" aria-label="Display" style={{...SIDE_COLUMN_STYLE, gap: 4}}>
        <MinusButton
          className="play-display-minimise"
          collapsed={!!collapsed}
          minimiseLabel={MINIMISE_LABEL}
          restoreLabel={RESTORE_LABEL}
          controls={id + '-canvas'}
          style={modeIconStyle(false)}
          onClick={onMinimise} />
        {DISPLAYS.map(d => (
          <button
            key={d.id}
            type="button"
            className={'play-display-select ' + d.id + '-select' + (d.id === id ? ' selected' : '')}
            aria-label={d.title}
            aria-pressed={d.id === id}
            title={'Show the ' + d.title.toLowerCase()}
            style={modeIconStyle(d.id === id)}
            onClick={() => onSelect(d.id)}>
            <DisplayIcon id={d.id} />
          </button>
        ))}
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
  onSelect: PropTypes.func.isRequired,
  selected: PropTypes.bool,
  soundOn: PropTypes.bool,
  collapsed: PropTypes.bool,
  onMinimise: PropTypes.func,
};

const subscribeMeter = (instance, cb) => instance.onMeter(cb);
const subscribeScope = (instance, cb) => instance.onScope(cb);

const DisplayIcon = ({ id }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
    fill="none" stroke="#333" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    {id === 'play-meter' && <path d="M5 17 L5 9 M10 17 L10 4 M15 17 L15 11" />}
    {id === 'play-scope' && <path d="M1 10 C4 0 7 0 10 10 S16 20 19 10" />}
    {id === 'play-spectrum' && <path d="M2 17 L2 12 M5 17 L5 6 M8 17 L8 9 M11 17 L11 3 M14 17 L14 10 M17 17 L17 14" />}
  </svg>
);

DisplayIcon.propTypes = { id: PropTypes.string.isRequired };

export const DISPLAYS = [
  { id: 'play-meter', title: 'VU meter', subscribe: subscribeMeter, draw: drawMeter },
  { id: 'play-scope', title: 'Scope', subscribe: subscribeScope, draw: drawScope },
  { id: 'play-spectrum', title: 'Frequency', subscribe: subscribeScope, draw: drawSpectrum },
];

const PlayDisplays = ({ instance, collapsed: collapsedProp, onMinimise, soundOn = true }) => {
  const [index, setIndex] = useState(0);
  const [ownCollapsed, setOwnCollapsed] = useState(false);
  const controlled = collapsedProp !== undefined;
  const collapsed = controlled ? !!collapsedProp : ownCollapsed;
  const minimise = () => (controlled ? onMinimise && onMinimise() : setOwnCollapsed(c => !c));
  const next = () => setIndex(i => (i + 1) % DISPLAYS.length);
  const select = id => setIndex(DISPLAYS.findIndex(x => x.id === id));
  const d = DISPLAYS[index];
  return (
    <div className="play-displays" style={{marginBottom: 15}}>
      <Display key={d.id} {...d} instance={instance} onNext={next} onSelect={select} soundOn={soundOn}
        collapsed={collapsed} onMinimise={minimise} />
    </div>
  );
};

PlayDisplays.propTypes = { instance: PropTypes.object, collapsed: PropTypes.bool, onMinimise: PropTypes.func, soundOn: PropTypes.bool };

export default PlayDisplays;
