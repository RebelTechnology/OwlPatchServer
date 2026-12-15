import { describe, it, expect, vi } from 'vitest';
import { createKeyTone, noteFrequency, bendCents } from './keyTone';

const fakeContext = () => {
  const oscs = [];
  const ctx = {
    currentTime: 1,
    createOscillator: () => {
      const o = {
        type: 'sine', frequency: { value: 0 }, detune: { value: 0 },
        connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
      };
      oscs.push(o);
      return o;
    },
    createGain: () => ({
      gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      connect: vi.fn(), disconnect: vi.fn(),
    }),
  };
  return { ctx, oscs };
};

describe('keyTone', () => {
  it('maps MIDI notes to frequencies', () => {
    expect(noteFrequency(69)).toBeCloseTo(440);
    expect(noteFrequency(57)).toBeCloseTo(220);
    expect(noteFrequency(60)).toBeCloseTo(261.626, 2);
  });

  it('plays an oscillator of the chosen waveform at the note frequency into the target', () => {
    const { ctx, oscs } = fakeContext();
    const target = {};
    const tone = createKeyTone(ctx, target, 'sawtooth');
    tone.noteOn(69);
    expect(oscs).toHaveLength(1);
    expect(oscs[0].type).toBe('sawtooth');
    expect(oscs[0].frequency.value).toBeCloseTo(440);
    expect(oscs[0].start).toHaveBeenCalled();
    // oscillator -> gain -> target
    const gain = oscs[0].connect.mock.calls[0][0];
    expect(gain.connect).toHaveBeenCalledWith(target);
  });

  it('ignores a repeated note on and releases on note off', () => {
    const { ctx, oscs } = fakeContext();
    const tone = createKeyTone(ctx, {});
    tone.noteOn(60);
    tone.noteOn(60);
    expect(oscs).toHaveLength(1);
    expect(oscs[0].stop).not.toHaveBeenCalled();
    tone.noteOff(60);
    expect(oscs[0].stop).toHaveBeenCalledTimes(1);
    tone.noteOff(60);
    expect(oscs[0].stop).toHaveBeenCalledTimes(1);
  });

  it('releases all held notes', () => {
    const { ctx, oscs } = fakeContext();
    const tone = createKeyTone(ctx, {});
    tone.noteOn(60);
    tone.noteOn(64);
    tone.allOff();
    oscs.forEach(o => expect(o.stop).toHaveBeenCalled());
  });

  it('bends sounding and later notes by up to two semitones', () => {
    expect(bendCents(8192)).toBe(0);
    expect(bendCents(16384)).toBeCloseTo(200);
    expect(bendCents(0)).toBeCloseTo(-200);
    const { ctx, oscs } = fakeContext();
    const tone = createKeyTone(ctx, {}, 'sawtooth');
    tone.noteOn(60);
    tone.setPitchBend(0);
    expect(oscs[0].detune.value).toBeCloseTo(-200);
    tone.noteOn(64);
    expect(oscs[1].detune.value).toBeCloseTo(-200);
    tone.setPitchBend(8192);
    expect(oscs[0].detune.value).toBe(0);
    expect(oscs[1].detune.value).toBe(0);
  });
});
