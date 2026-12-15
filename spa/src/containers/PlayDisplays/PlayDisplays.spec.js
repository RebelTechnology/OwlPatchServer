import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import PlayDisplays, { drawMeter, drawScope, drawSpectrum, BANDS, WIDTH, HEIGHT, MINIMISE_LABEL, RESTORE_LABEL } from './PlayDisplays';
import { fftMagnitudes } from 'lib/fft';

// A webAudio instance that records subscriptions and lets the test push data.
const fakeInstance = () => {
  const meter = new Set();
  const scope = new Set();
  return {
    meter, scope,
    onMeter: vi.fn(cb => { meter.add(cb); return () => meter.delete(cb); }),
    onScope: vi.fn(cb => { scope.add(cb); return () => scope.delete(cb); }),
    pushMeter: m => meter.forEach(cb => cb(m)),
    pushScope: s => scope.forEach(cb => cb(s)),
  };
};

const sine = (freq, n, rate, amp = 0.5) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * freq * i / rate));

const METER = { peak: { in: [0.1, 0.1], out: [0.5, 0.4] }, rms: { in: [0.05, 0.05], out: [0.3, 0.2] } };
const SCOPE = { sampleRate: 48000, samples: [sine(1500, 1024, 48000), sine(1500, 1024, 48000)] };

describe('fftMagnitudes', () => {
  it('puts a sine on a bin at its amplitude and nothing elsewhere', () => {
    const n = 1024;
    const rate = 48000;
    const bin = 32;
    const mags = fftMagnitudes(sine(bin * rate / n, n, rate, 0.8));
    expect(mags.length).toBe(n / 2);
    expect(mags[bin]).toBeCloseTo(0.8, 2);
    let peak = 0;
    mags.forEach((m, k) => { if(m > mags[peak]){ peak = k; } });
    expect(peak).toBe(bin);
    expect(mags[bin + 6]).toBeLessThan(0.01);
    expect(mags[bin - 6]).toBeLessThan(0.01);
  });

  it('rejects lengths that are not a power of two', () => {
    expect(() => fftMagnitudes(new Float32Array(1000))).toThrow();
  });
});

// Records the filled rectangles with the fill style in force.
const recordingCtx = () => {
  const rects = [];
  const ctx = {
    fillStyle: '',
    fillRect: (x, y, w, h) => rects.push({ x, y, w, h, fill: ctx.fillStyle }),
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  };
  return { ctx, rects };
};

describe('drawMeter (vertical bars)', () => {
  const barsOf = rects => rects.filter(r => r.fill !== '#231f20' && r.w < WIDTH);
  const coloured = rects => barsOf(rects).filter(r => r.fill !== '#676565');
  const peaks = rects => barsOf(rects).filter(r => r.fill === '#676565');

  it('draws one bar per channel: four for stereo in and out', () => {
    const { ctx, rects } = recordingCtx();
    drawMeter(ctx, METER);
    expect(peaks(rects)).toHaveLength(4);
    expect(coloured(rects)).toHaveLength(4);
    const xs = peaks(rects).map(r => r.x);
    expect(new Set(xs).size).toBe(4);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  });

  it('draws two bars for a mono patch, one input and one output', () => {
    const { ctx, rects } = recordingCtx();
    drawMeter(ctx, { peak: { in: [0.1], out: [0.5] }, rms: { in: [0.05], out: [0.3] } });
    expect(peaks(rects)).toHaveLength(2);
    expect(coloured(rects)).toHaveLength(2);
  });

  it('grows the bars upward from a common baseline, with the level on a -60 to 0 dB scale', () => {
    const { ctx, rects } = recordingCtx();
    const strongest = drawMeter(ctx, { peak: { in: [1, 0.1], out: [0.001, 0] }, rms: { in: [0.5, 0.05], out: [0.0005, 0] } });
    expect(strongest).toBe(1);
    const bars = peaks(rects);
    const bottoms = bars.map(r => r.y + r.h);
    bottoms.forEach(b => expect(b).toBeCloseTo(bottoms[0]));
    expect(bottoms[0]).toBeLessThan(HEIGHT);
    expect(bars.every(r => r.h > r.w || r.h >= 0)).toBe(true);
    // 0 dB is the tallest bar, -20 dB is a third lower, -60 dB (0.001) is empty.
    expect(bars[0].h).toBeGreaterThan(bars[1].h);
    expect(bars[1].h / bars[0].h).toBeCloseTo(40 / 60, 2);
    expect(bars[2].h).toBeCloseTo(0, 5);
    // The RMS bar is never taller than its peak bar.
    coloured(rects).forEach((r, i) => expect(r.h).toBeLessThanOrEqual(bars[i].h + 1e-9));
  });

  it('draws a bar green up to the yellow threshold and yellow or orange only above it', () => {
    const { ctx, rects } = recordingCtx();
    drawMeter(ctx, { peak: { in: [0.1], out: [0.95] }, rms: { in: [0.1], out: [0.9] } });
    const input = coloured(rects).filter(r => r.fill === '#22c55e');
    expect(input).toHaveLength(2); // the quiet input bar is all green; the loud output bar's lower part too
    const out = coloured(rects).filter(r => r.x === peaks(rects)[1].x);
    expect(out.map(r => r.fill)).toEqual(['#22c55e', '#eab308', '#f97316']);
    const barH = HEIGHT - 12 - 2; // the bars' full height: the display less the labels and the top margin
    const top = peaks(rects)[1].y;
    // green from the baseline up to -6 dB, yellow to -3 dB, orange from there to the level
    expect(out[0].h).toBeCloseTo(barH * 54 / 60, 5);
    expect(out[1].h).toBeCloseTo(barH * 3 / 60, 5);
    expect(out[1].y + out[1].h).toBeCloseTo(out[0].y, 5);
    expect(out[2].y + out[2].h).toBeCloseTo(out[1].y, 5);
    expect(out[2].y).toBeGreaterThanOrEqual(top - 1e-9);
  });

  it('draws only the part above -3 dB red on a clipping channel, the rest still green and yellow', () => {
    const { ctx, rects } = recordingCtx();
    drawMeter(ctx, { peak: { in: [1, 0], out: [0.5, 0] }, rms: { in: [0.95, 0], out: [0.3, 0] } });
    const bar = coloured(rects).filter(r => r.x === peaks(rects)[0].x);
    expect(bar.map(r => r.fill)).toEqual(['#22c55e', '#eab308', '#ef4444']);
    expect(coloured(rects).some(r => r.fill === '#c00')).toBe(false);
    // the other bars are not red
    expect(coloured(rects).filter(r => r.fill === '#ef4444')).toHaveLength(1);
  });
});

describe('PlayDisplays', () => {
  let ctx;
  let instance;
  let frames;
  let raf;
  let caf;

  const runFrames = () => act(() => {
    const pending = frames.slice();
    frames.length = 0;
    pending.forEach(f => f && f());
  });
  const setup = () => render(<PlayDisplays instance={instance} />);
  const NAMES = { 'play-meter': 'VU meter', 'play-scope': 'Scope', 'play-spectrum': 'Frequency' };
  const toggle = (container, id) => container.querySelector(`#${id} button[aria-label="${NAMES[id]}"]`);
  const icon = (container, name) => container.querySelector(`.play-display-side button[aria-label="${name}"]`);
  const drawCalls = () => ctx.fillRect.mock.calls.length + ctx.stroke.mock.calls.length;

  beforeEach(() => {
    instance = fakeInstance();
    ctx = {};
    ['fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke'].forEach(k => { ctx[k] = vi.fn(); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    frames = [];
    raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
    caf = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames[id - 1] = null; });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const IDS = ['play-meter', 'play-scope', 'play-spectrum'];
  const shownIds = container => IDS.filter(id => container.querySelector(`#${id}-canvas`));

  it('shows only the VU meter at first, and subscribes only for it', () => {
    const { container } = setup();
    expect(shownIds(container)).toEqual(['play-meter']);
    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    expect(instance.meter.size).toBe(1);
    expect(instance.scope.size).toBe(0);
  });

  it('a click on the display steps meter, scope, frequency graph, and round to the meter', () => {
    const { container } = setup();
    const seen = [];
    for(let i = 0; i < 4; i++){
      fireEvent.click(container.querySelector('canvas'));
      seen.push(shownIds(container));
    }
    expect(seen).toEqual([['play-scope'], ['play-spectrum'], ['play-meter'], ['play-scope']]);
  });

  it('the three icons choose the display directly, and mark the one shown', () => {
    const { container } = setup();
    const side = container.querySelector('.play-display-side');
    expect([...side.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))
      .toEqual([MINIMISE_LABEL, 'VU meter', 'Scope', 'Frequency']);
    expect(side.querySelectorAll('button svg')).toHaveLength(4);
    side.querySelectorAll('button').forEach(b => expect(b.getAttribute('title')).toBeTruthy());
    expect(side.textContent).toBe('');
    fireEvent.click(icon(container, 'Frequency'));
    expect(shownIds(container)).toEqual(['play-spectrum']);
    expect(icon(container, 'Frequency').getAttribute('aria-pressed')).toBe('true');
    expect(icon(container, 'Frequency').className).toContain('selected');
    expect(icon(container, 'Scope').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(icon(container, 'Scope'));
    expect(shownIds(container)).toEqual(['play-scope']);
    fireEvent.click(icon(container, 'VU meter'));
    expect(shownIds(container)).toEqual(['play-meter']);
    expect(container.querySelector('.play-display-toggle')).toBeNull();
    expect([...container.querySelectorAll('button')].every(b => b.querySelector('svg'))).toBe(true);
  });

  it('draws the display shown from its data', () => {
    const { container } = setup();
    act(() => { instance.pushMeter(METER); instance.pushScope(SCOPE); });
    runFrames();
    expect(Number(container.querySelector('#play-meter-canvas').dataset.signal)).toBeCloseTo(0.5);
    fireEvent.click(container.querySelector('canvas'));
    act(() => { instance.pushScope(SCOPE); });
    runFrames();
    expect(Number(container.querySelector('#play-scope-canvas').dataset.signal)).toBeGreaterThan(0.4);
    fireEvent.click(container.querySelector('canvas'));
    act(() => { instance.pushScope(SCOPE); });
    runFrames();
    expect(Number(container.querySelector('#play-spectrum-canvas').dataset.signal)).toBeGreaterThan(0.3);
    expect(container.querySelector('#play-spectrum-canvas').dataset.draws).toBe('1');
  });

  it('coalesces data into one frame, and has no frame pending without data', () => {
    setup();
    expect(frames.length).toBe(0);
    act(() => { instance.pushMeter(METER); instance.pushMeter(METER); instance.pushMeter(METER); });
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('only the display shown is subscribed: stepping moves the subscription, nothing else is measured', () => {
    const { container } = setup();
    fireEvent.click(container.querySelector('canvas')); // scope
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(1);
    fireEvent.click(container.querySelector('canvas')); // frequency graph
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(1);
    fireEvent.click(container.querySelector('canvas')); // meter
    expect(instance.meter.size).toBe(1);
    expect(instance.scope.size).toBe(0);
  });

  it('data for a display that is not shown requests no frame and draws nothing', () => {
    const { container } = setup();
    fireEvent.click(container.querySelector('canvas')); // scope; the meter is hidden
    raf.mockClear();
    ctx.fillRect.mockClear();
    act(() => { instance.pushMeter(METER); });
    runFrames();
    expect(raf).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('canvas')); // frequency graph
    act(() => { instance.pushMeter(METER); });
    expect(raf).not.toHaveBeenCalled();
  });

  it('stepping away with a frame pending cancels it, so nothing draws afterwards', () => {
    const { container } = setup();
    act(() => { instance.pushMeter(METER); });
    expect(frames.length).toBe(1);
    fireEvent.click(container.querySelector('canvas'));
    expect(caf).toHaveBeenCalled();
    ctx.fillRect.mockClear();
    runFrames();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('subscribes nothing without an instance', () => {
    const { container } = render(<PlayDisplays />);
    expect(container.querySelector('canvas')).not.toBeNull();
    expect(instance.meter.size + instance.scope.size).toBe(0);
  });

  describe('the minus', () => {
    const minimise = container => container.querySelector('.play-display-side .play-display-minimise');

    it('stands above the selector, to the right of the display, and collapses it', () => {
      const { container } = setup();
      const side = container.querySelector('.play-display-side');
      expect([...side.children].map(c => c.className.split(' ')[0])).toEqual(['play-display-minimise', 'play-display-select', 'play-display-select', 'play-display-select']);
      expect(side.previousElementSibling.id).toBe('play-meter-canvas');
      expect(side.parentElement.lastElementChild).toBe(side);
      expect(minimise(container).querySelectorAll('path').length).toBe(1);
      expect(minimise(container).querySelector('path').getAttribute('d')).toBe('M4 10 L16 10');
      expect(minimise(container).getAttribute('aria-expanded')).toBe('true');
      expect(minimise(container).getAttribute('aria-label')).toBe(MINIMISE_LABEL);
      fireEvent.click(minimise(container));
      expect(minimise(container).getAttribute('aria-label')).toBe(RESTORE_LABEL);
      expect(minimise(container).querySelector('path').getAttribute('d')).toBe('M4 10 L16 10 M10 4 L10 16'); // a plus
      expect(container.querySelector('canvas')).toBeNull();
      expect(minimise(container).getAttribute('aria-expanded')).toBe('false');
      expect(icon(container, 'VU meter').getAttribute('aria-pressed')).toBe('true');
    });

    it('does no meter, scope or FFT work while collapsed, and resumes when restored', () => {
      const { container } = setup();
      fireEvent.click(minimise(container));
      expect(instance.meter.size + instance.scope.size).toBe(0);
      raf.mockClear();
      ctx.fillRect.mockClear();
      act(() => { instance.pushMeter(METER); instance.pushScope(SCOPE); });
      runFrames();
      expect(raf).not.toHaveBeenCalled();
      expect(ctx.fillRect).not.toHaveBeenCalled();
      fireEvent.click(minimise(container));
      expect(container.querySelector('#play-meter-canvas')).not.toBeNull();
      expect(instance.meter.size).toBe(1);
      act(() => { instance.pushMeter(METER); });
      runFrames();
      expect(Number(container.querySelector('#play-meter-canvas').dataset.signal)).toBeCloseTo(0.5);
    });

    it('stays collapsed when stepping to the scope and the frequency graph, with no subscription', () => {
      const { container } = setup();
      fireEvent.click(minimise(container));
      fireEvent.click(icon(container, 'Scope'));
      expect(icon(container, 'Scope').getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('canvas')).toBeNull();
      expect(instance.meter.size + instance.scope.size).toBe(0);
    });

    it('takes its state from collapsed and onMinimise when it is given them', () => {
      const onMinimise = vi.fn();
      const { container, rerender } = render(<PlayDisplays instance={instance} collapsed={false} onMinimise={onMinimise} />);
      fireEvent.click(minimise(container));
      expect(onMinimise).toHaveBeenCalledTimes(1);
      expect(container.querySelector('canvas')).not.toBeNull();
      rerender(<PlayDisplays instance={instance} collapsed onMinimise={onMinimise} />);
      expect(container.querySelector('canvas')).toBeNull();
      expect(instance.meter.size + instance.scope.size).toBe(0);
      rerender(<PlayDisplays instance={instance} collapsed={false} onMinimise={onMinimise} />);
      expect(container.querySelector('#play-meter-canvas')).not.toBeNull();
    });

    it('cancels a frame that is pending when it collapses', () => {
      const { container } = setup();
      act(() => { instance.pushMeter(METER); });
      expect(frames.length).toBe(1);
      fireEvent.click(minimise(container));
      expect(caf).toHaveBeenCalled();
    });
  });

  describe('sound off', () => {
    const lastRects = () => ctx.fillRect.mock.calls.map(c => c[3]);
    const setupOff = () => render(<PlayDisplays instance={instance} soundOn={false} />);

    it('draws the meter at rest, with no bar, and subscribes to nothing', () => {
      const { container } = setupOff();
      expect(container.querySelector('#play-meter-canvas').dataset.draws).toBe('1');
      expect(instance.meter.size + instance.scope.size).toBe(0);
      // only the background (full height) and bars of zero height
      const heights = ctx.fillRect.mock.calls.slice(1).map(c => c[3]);
      expect(heights.length).toBeGreaterThan(0);
      heights.forEach(h => expect(h).toBeCloseTo(0, 5));
    });

    it('turning the sound off brings the meter to zero', () => {
      const { container, rerender } = render(<PlayDisplays instance={instance} soundOn />);
      act(() => { instance.pushMeter(METER); });
      runFrames();
      ctx.fillRect.mockClear();
      rerender(<PlayDisplays instance={instance} soundOn={false} />);
      expect(container.querySelector('#play-meter-canvas').dataset.draws).toBe('2');
      ctx.fillRect.mock.calls.slice(1).forEach(c => expect(c[3]).toBeCloseTo(0, 5));
      expect(instance.meter.size).toBe(0);
      act(() => { instance.pushMeter(METER); });
      expect(raf).toHaveBeenCalledTimes(1);
    });

    it('turning the sound off clears the scope to a flat line and the frequency graph to nothing', () => {
      const { container, rerender } = render(<PlayDisplays instance={instance} soundOn />);
      fireEvent.click(icon(container, 'Scope'));
      act(() => { instance.pushScope(SCOPE); });
      runFrames();
      ctx.lineTo.mockClear();
      rerender(<PlayDisplays instance={instance} soundOn={false} />);
      const ys = ctx.lineTo.mock.calls.map(c => c[1]);
      expect(ys.length).toBeGreaterThan(WIDTH - 1);
      ys.forEach(y => expect(y).toBeCloseTo(HEIGHT / 2, 5));
      fireEvent.click(icon(container, 'Frequency'));
      expect(container.querySelector('#play-spectrum-canvas').dataset.draws).toBe('1');
      ctx.fillRect.mock.calls.slice(-BANDS).forEach(c => expect(c[3]).toBeCloseTo(0, 5));
      expect(instance.scope.size).toBe(0);
    });

    it('restoring the minimised row with the sound off draws the current display at rest', () => {
      const props = { instance, soundOn: false, onMinimise: () => {} };
      const { container, rerender } = render(<PlayDisplays {...props} collapsed />);
      expect(container.querySelector('canvas')).toBeNull();
      ctx.fillRect.mockClear();
      rerender(<PlayDisplays {...props} collapsed={false} />);
      expect(container.querySelector('#play-meter-canvas').dataset.draws).toBe('1');
      expect(ctx.fillRect).toHaveBeenCalled();
      expect(lastRects().length).toBeGreaterThan(4);
      fireEvent.click(icon(container, 'Scope'));
      expect(container.querySelector('#play-scope-canvas').dataset.draws).toBe('1');
      expect(ctx.stroke).toHaveBeenCalled();
    });
  });

  it('unsubscribes everything on unmount', () => {
    const { unmount } = setup();
    unmount();
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(0);
  });
});

describe('the scope triggers on a rising zero crossing', () => {
  const traces = (block, count = 1) => {
    const pts = [];
    const ctx = { fillRect() {}, beginPath() {}, stroke() {}, moveTo: (x, y) => pts.push([x, y]), lineTo: (x, y) => pts.push([x, y]) };
    const strongest = drawScope(ctx, { sampleRate: 48000, samples: Array.from({ length: count }, () => block) });
    return { ys: pts.filter(p => p[0] === 0 || p[0] > 0).map(p => p[1]), pts, strongest };
  };
  // the first point of the trace (after the centre line's two points)
  const firstY = block => {
    const pts = [];
    const ctx = { fillRect() {}, beginPath() {}, stroke() {}, moveTo: (x, y) => pts.push([x, y]), lineTo: (x, y) => pts.push([x, y]) };
    drawScope(ctx, { sampleRate: 48000, samples: [block] });
    return pts[2][1]; // 0: centre line start, 1: centre line end, 2: trace start
  };
  const wave = (f, n, offset, shape) => Float32Array.from({ length: n }, (_, i) => {
    const phase = ((i + offset) * f / 48000) % 1;
    return shape === 'saw' ? 0.8 * (2 * phase - 1) : 0.8 * Math.sin(2 * Math.PI * phase);
  });

  it('starts a sine at the same phase on consecutive frames, whatever the block starts at', () => {
    const ys = [0, 137, 700, 1500, 2048 * 3 + 11].map(off => firstY(wave(1234.5, 2048, off, 'sine')));
    ys.forEach(y => expect(y).toBeCloseTo(HEIGHT / 2, 0));
  });

  it('starts a saw at the same phase on consecutive frames', () => {
    // a saw rises through zero in the middle of each period
    const ys = [0, 91, 333, 2048, 5000].map(off => firstY(wave(777, 2048, off, 'saw')));
    ys.forEach(y => expect(Math.abs(y - HEIGHT / 2)).toBeLessThan(3));
  });

  it('draws a block with no crossing, as before', () => {
    const flat = new Float32Array(2048).fill(0.5);
    const { strongest, pts } = traces(flat);
    expect(strongest).toBeCloseTo(0.5);
    expect(pts.length).toBeGreaterThan(WIDTH);
    const down = Float32Array.from({ length: 2048 }, (_, i) => -i / 2048);
    expect(traces(down).strongest).toBeGreaterThan(0.2);
  });
});

describe('the frequency graph bands', () => {
  const bandsOf = block => {
    const rects = [];
    const ctx = { fillStyle: '', fillRect: (x, y, w, h) => rects.push({ x, y, w, h }), beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
    drawSpectrum(ctx, { sampleRate: 48000, samples: [block, block] });
    return rects.slice(1);
  };

  it('draws twice as many bands as there are pixels, over the same range', () => {
    const rects = bandsOf(sine(1000, 2048, 48000));
    expect(BANDS).toBe(WIDTH * 2);
    expect(rects).toHaveLength(BANDS);
    expect(rects[0].x).toBe(0);
    expect(rects[BANDS - 1].x + rects[BANDS - 1].w).toBeCloseTo(WIDTH);
  });

  it('puts a test tone in the right band', () => {
    [440, 1000, 5000, 12000].forEach(f => {
      const rects = bandsOf(sine(f, 2048, 48000));
      let top = 0;
      rects.forEach((r, i) => { if(r.h > rects[top].h){ top = i; } });
      const centre = 20 * Math.pow(24000 / 20, (top + 0.5) / BANDS);
      expect(Math.abs(Math.log(centre / f))).toBeLessThan(Math.log(24000 / 20) / BANDS * 4);
    });
  });
});
