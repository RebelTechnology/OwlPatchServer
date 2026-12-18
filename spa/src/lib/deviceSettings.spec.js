import { describe, it, expect } from 'vitest';
import {
  parseConfiguration, configurationMessage, codecSupport, gainRange, formatSetting, REPORTED_SETTINGS, REPORTED_NAMES,
  NO_CODEC_SETTINGS, supportsBlockSize, blockLatency, formatLatency, blockSizeChoices
} from './deviceSettings';

const message = text => [0xF0, 0x7D, 0x20, 0x03, ...Array.from(text, c => c.charCodeAt(0)), 0xF7];

describe('parseConfiguration', () => {
  it('reads the name and the hexadecimal value', () => {
    expect(parseConfiguration(message('FSbb80'))).toEqual({ name: 'FS', value: 48000 });
    expect(parseConfiguration(message('BY0'))).toEqual({ name: 'BY', value: 0 });
    expect(parseConfiguration(message('BS40'))).toEqual({ name: 'BS', value: 64 });
  });

  it('reads a negative value, written with a minus or as a 32-bit number', () => {
    expect(parseConfiguration(message('IO-800'))).toEqual({ name: 'IO', value: -2048 });
    expect(parseConfiguration(message('IOfffff800'))).toEqual({ name: 'IO', value: -2048 });
  });

  it('refuses what is not a setting', () => {
    expect(parseConfiguration(message(''))).toBeNull();
    expect(parseConfiguration(message('FS'))).toBeNull();
    expect(parseConfiguration(message('fs10'))).toBeNull();
    expect(parseConfiguration(message('FSzz'))).toBeNull();
    expect(parseConfiguration(message('FS0x10'))).toBeNull();
    expect(parseConfiguration(message('FS123456789'))).toBeNull();
  });
});

describe('configurationMessage', () => {
  it('writes the name and the value in hexadecimal', () => {
    expect(configurationMessage('OG', 100)).toEqual([0xF0, 0x7D, 0x52, 0x03, 0x4F, 0x47, 0x36, 0x34, 0xF7]);
    expect(configurationMessage('MI', -1)).toEqual([0xF0, 0x7D, 0x52, 0x03, ...Array.from('MI-1', c => c.charCodeAt(0)), 0xF7]);
  });

  it('keeps every byte below 0x80', () => {
    expect(configurationMessage('IG', -128).slice(1, -1).every(b => b < 0x80)).toBe(true);
  });
});

describe('the reported settings', () => {
  it('are the ones the device reports and no others', () => {
    expect(REPORTED_NAMES.sort()).toEqual(['BD', 'BL', 'BS', 'BY', 'DF', 'FS', 'IO', 'IS', 'OO', 'OS', 'PC', 'SW']);
    ['IG', 'OG', 'HP', 'MI', 'MO', 'BE', 'BM', 'EP'].forEach(name => expect(REPORTED_NAMES).not.toContain(name));
  });

  it('are shown with a unit, or as On and Off, and a dash before they are read', () => {
    const by = name => REPORTED_SETTINGS.find(s => s.name === name);
    expect(formatSetting(by('FS'), 48000)).toBe('48000 Hz');
    expect(formatSetting(by('BS'), 64)).toBe('64 samples');
    expect(formatSetting(by('BL'), 1)).toBe('On');
    expect(formatSetting(by('BY'), 0)).toBe('Off');
    expect(formatSetting(by('IO'), -2048)).toBe('-2048');
    expect(formatSetting(by('FS'), undefined)).toBe('–');
  });
});

describe('codecSupport', () => {
  it('is not known before the device reports its firmware', () => {
    expect(codecSupport(null)).toBeNull();
    expect(codecSupport('')).toBeNull();
  });

  it.each(['Genius v22.6.0', 'Magus v21.2', 'Lich v22', 'Wizard v21', 'Alchemist v21', 'Witch v21'])('%s: bypass, output gain and high-pass', fw => {
    expect(codecSupport(fw)).toEqual({ bypass: true, inputGain: false, outputGain: true, highPass: true, swap: true });
  });

  it.each(['Xibeca v22', 'Noctua v22'])('%s: input gain, output gain and high-pass, no bypass', fw => {
    expect(codecSupport(fw)).toEqual({ bypass: false, inputGain: true, outputGain: true, highPass: true, swap: true });
  });

  it.each(['OWL Modular v21.2', 'OWL-Modular v21.2', 'OWL Rack v21'])('%s: every codec setting', fw => {
    expect(codecSupport(fw)).toEqual({ bypass: true, inputGain: true, outputGain: true, highPass: true, swap: true });
  });

  it.each(['OWL Pedal v21.2', 'Something v1'])('%s: only what every codec does', fw => {
    expect(codecSupport(fw)).toEqual({ bypass: false, inputGain: false, outputGain: true, highPass: true, swap: true });
  });

  it('has no codec setting on a device without a codec', () => {
    expect(codecSupport('Mussol v22')).toEqual(NO_CODEC_SETTINGS);
  });

  it('gives the PCM3168A a signed gain range and the others 0 to 127', () => {
    expect(gainRange('Xibeca v22')).toEqual({ min: -128, max: 127 });
    expect(gainRange('Genius v22')).toEqual({ min: 0, max: 127 });
    expect(gainRange(null)).toEqual({ min: 0, max: 127 });
  });
});

describe('block size', () => {
  it('calculates the latency of one block in milliseconds', () => {
    expect(blockLatency(48, 48000)).toBeCloseTo(1, 10);
    expect(blockLatency(64, 48000)).toBeCloseTo(1.3333, 4);
    expect(blockLatency(512, 96000)).toBeCloseTo(5.3333, 4);
  });

  it('has no latency when the block size or the sample rate is not known', () => {
    expect(blockLatency(64, undefined)).toBeNull();
    expect(blockLatency(undefined, 48000)).toBeNull();
    expect(blockLatency(0, 48000)).toBeNull();
    expect(formatLatency(null)).toBe('–');
    expect(formatLatency(1.3333)).toBe('1.33 ms');
    expect(formatLatency(10.667)).toBe('10.7 ms');
  });

  it('is supported only by firmware that reports it', () => {
    expect(supportsBlockSize({ FS: 48000, BS: 64 })).toBe(true);
    expect(supportsBlockSize({ FS: 48000 })).toBe(false);
    expect(supportsBlockSize({})).toBe(false);
    expect(supportsBlockSize(undefined)).toBe(false);
  });

  it('lists the reported size among the choices when it is not a usual one', () => {
    expect(blockSizeChoices(64)).toEqual([16, 32, 64, 128, 256, 512]);
    expect(blockSizeChoices(48)).toEqual([16, 32, 48, 64, 128, 256, 512]);
  });
});
