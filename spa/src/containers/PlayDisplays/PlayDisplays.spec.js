import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import PlayDisplays from './PlayDisplays';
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

  it('shows all three displays at first, subscribed, with aria-expanded true', () => {
    const { container } = setup();
    ['play-meter', 'play-scope', 'play-spectrum'].forEach(id => {
      expect(toggle(container, id).getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector(`#${id}-canvas`)).not.toBeNull();
    });
    expect(instance.meter.size).toBe(1);
    expect(instance.scope.size).toBe(2);
  });

  it('draws each display from its data', () => {
    const { container } = setup();
    act(() => { instance.pushMeter(METER); instance.pushScope(SCOPE); });
    runFrames();
    expect(Number(container.querySelector('#play-meter-canvas').dataset.signal)).toBeCloseTo(0.5);
    expect(Number(container.querySelector('#play-scope-canvas').dataset.signal)).toBeGreaterThan(0.4);
    expect(Number(container.querySelector('#play-spectrum-canvas').dataset.signal)).toBeGreaterThan(0.3);
    ['play-meter', 'play-scope', 'play-spectrum'].forEach(id => {
      expect(container.querySelector(`#${id}-canvas`).dataset.draws).toBe('1');
    });
  });

  it('coalesces data into one frame, and has no frame pending without data', () => {
    setup();
    expect(frames.length).toBe(0);
    act(() => { instance.pushMeter(METER); instance.pushMeter(METER); instance.pushMeter(METER); });
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['play-meter', 'meter'],
    ['play-scope', 'scope'],
    ['play-spectrum', 'scope'],
  ])('%s hides on a header click and on a canvas click, stops drawing and unsubscribes', (id, kind) => {
    const { container } = setup();
    const before = instance[kind].size;
    fireEvent.click(toggle(container, id));
    expect(toggle(container, id).getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector(`#${id}-canvas`)).toBeNull();
    expect(instance[kind].size).toBe(before - 1);

    fireEvent.click(toggle(container, id)); // shown again
    expect(container.querySelector(`#${id}-canvas`)).not.toBeNull();
    expect(instance[kind].size).toBe(before);
    fireEvent.click(container.querySelector(`#${id}-canvas`)); // the display itself hides it
    expect(container.querySelector(`#${id}-canvas`)).toBeNull();
    expect(instance[kind].size).toBe(before - 1);
  });

  it('a hidden display does no drawing and requests no frames', () => {
    const { container } = setup();
    ['play-meter', 'play-scope', 'play-spectrum'].forEach(id => fireEvent.click(toggle(container, id)));
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(0);
    raf.mockClear();
    ctx.fillRect.mockClear();
    ctx.stroke.mockClear();
    act(() => { instance.pushMeter(METER); instance.pushScope(SCOPE); });
    runFrames();
    expect(raf).not.toHaveBeenCalled();
    expect(drawCalls()).toBe(0);
  });

  it('hiding with a frame pending cancels it, so nothing draws afterwards', () => {
    const { container } = setup();
    act(() => { instance.pushMeter(METER); });
    expect(frames.length).toBe(1);
    fireEvent.click(toggle(container, 'play-meter'));
    expect(caf).toHaveBeenCalled();
    ctx.fillRect.mockClear();
    runFrames();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('the scope and frequency graph share onScope: it stays subscribed until both are hidden', () => {
    const { container } = setup();
    fireEvent.click(toggle(container, 'play-scope'));
    expect(instance.scope.size).toBe(1);
    ctx.fillRect.mockClear();
    act(() => { instance.pushScope(SCOPE); });
    runFrames();
    expect(container.querySelector('#play-spectrum-canvas').dataset.draws).toBe('1');
    fireEvent.click(toggle(container, 'play-spectrum'));
    expect(instance.scope.size).toBe(0);
  });

  it('unsubscribes everything on unmount', () => {
    const { unmount } = setup();
    unmount();
    expect(instance.meter.size).toBe(0);
    expect(instance.scope.size).toBe(0);
  });
});
