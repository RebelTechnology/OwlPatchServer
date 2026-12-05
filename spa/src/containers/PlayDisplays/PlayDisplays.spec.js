import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import PlayDisplays, { drawMeter, WIDTH, HEIGHT, MINIMISE_LABEL, RESTORE_LABEL } from './PlayDisplays';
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

  it('marks a clipping channel red', () => {
    const { ctx, rects } = recordingCtx();
    drawMeter(ctx, { peak: { in: [1, 0], out: [0.5, 0] }, rms: { in: [0.5, 0], out: [0.3, 0] } });
    expect(coloured(rects)[0].fill).toBe('#c00');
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
  const toggle = (container, id) => container.querySelector(`#${id} .play-display-toggle`);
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

  it('a click on the title steps too', () => {
    const { container } = setup();
    fireEvent.click(toggle(container, 'play-meter'));
    expect(shownIds(container)).toEqual(['play-scope']);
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

  describe('the minus (issue65, issue76)', () => {
    const minimise = container => container.querySelector('.play-display-side .play-display-minimise');

    it('stands above the selector, to the right of the display, and collapses it', () => {
      const { container } = setup();
      const side = container.querySelector('.play-display-side');
      expect([...side.children].map(c => c.className)).toEqual(['play-display-minimise', 'play-display-toggle']);
      expect(side.querySelector('.play-display-toggle').textContent).toBe('VU meter');
      expect(side.previousElementSibling.id).toBe('play-meter-canvas');
      expect(side.parentElement.lastElementChild).toBe(side);
      expect(minimise(container).querySelectorAll('path').length).toBe(1);
      expect(minimise(container).querySelector('path').getAttribute('d')).toBe('M4 10 L16 10');
      expect(minimise(container).getAttribute('aria-expanded')).toBe('true');
      expect(minimise(container).getAttribute('aria-label')).toBe(MINIMISE_LABEL);
      fireEvent.click(minimise(container));
      expect(minimise(container).getAttribute('aria-label')).toBe(RESTORE_LABEL);
      expect(minimise(container).querySelector('path').getAttribute('d')).toBe('M4 10 L16 10');
      expect(container.querySelector('canvas')).toBeNull();
      expect(minimise(container).getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('.play-display-toggle').textContent).toBe('VU meter');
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
      fireEvent.click(toggle(container, 'play-meter'));
      expect(container.querySelector('.play-display-toggle').textContent).toBe('Scope');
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

  it('unsubscribes everything on unmount', () => {
    const { unmount } = setup();
    unmount();
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(0);
  });
});
