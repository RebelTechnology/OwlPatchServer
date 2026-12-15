import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { detectPlatform, devicePlatform } from './devicePlatform';
import { setOwl3Detection } from './devicePlatform';
// These tests are of the OWL3 detection, which is off in the app for now (lib/devicePlatform.js).
beforeAll(() => setOwl3Detection(true));
afterAll(() => setOwl3Detection(false));

describe('detectPlatform', () => {
  it('reads the product from the firmware string', () => {
    expect(detectPlatform('OWL-MIDI-1', 'OWL Modular v21.2')).toBe('OWL2');
    expect(detectPlatform('OWL-MIDI-1', 'OpenWare Genius v24.1')).toBe('OWL3');
    expect(detectPlatform('Xibeca')).toBe('OWL3');
  });
  it('does not guess from a port name alone, or when the names disagree', () => {
    expect(detectPlatform('OWL-MIDI-2', null)).toBe(null);
    expect(detectPlatform('Genius Modular')).toBe(null);
  });
});

describe('devicePlatform', () => {
  const state = extra => ({ isConnected: true, targetId: 'a', connections: [{ id: 'a', name: 'OWL-MIDI-1' }], ...extra });
  it('is null without a device', () => expect(devicePlatform({ isConnected: false })).toBe(null));
  it('prefers the platform the user chose', () => {
    expect(devicePlatform(state({ platform: 'OWL3', firmWareVersion: 'OWL Modular v21.2' }))).toBe('OWL3');
  });
  it('uses the names, else null', () => {
    expect(devicePlatform(state({ firmWareVersion: 'Genius v24.1' }))).toBe('OWL3');
    expect(devicePlatform(state())).toBe(null);
  });
});

describe('OWL3 detection off (the app for now)', () => {
  it('takes every connected device to be OWL2, also one that names OWL3 or was set to it', () => {
    setOwl3Detection(false);
    try {
      expect(devicePlatform({ isConnected: true, firmWareVersion: 'OWL Genius v22', connections: [] })).toBe('OWL2');
      expect(devicePlatform({ isConnected: true, platform: 'OWL3', connections: [] })).toBe('OWL2');
      expect(devicePlatform({ isConnected: false })).toBe(null);
    } finally {
      setOwl3Detection(true);
    }
  });
});
