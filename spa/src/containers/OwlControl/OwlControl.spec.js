import React from 'react';
import { describe, it, expect, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

const actions = vi.hoisted(() => ({
  connectToOwl: () => ({ type: 'x' }),
  storePatchInDeviceSlot: () => ({ type: 'x' }),
  loadAndRunPatchOnDevice: vi.fn(() => ({ type: 'load' })),
  setDevicePlatform: platform => ({ type: 'SET_DEVICE_PLATFORM', platform })
}));
vi.mock('actions', () => actions);
vi.mock('lib/owlCmd', () => ({ deviceUUID: vi.fn(), pollStatus: vi.fn(), pollStatusStop: vi.fn() }));

import OwlControl from './OwlControl';
import * as owl from 'lib/owlCmd';
import owlState from 'reducers/owlState';
import { setOwl3Detection } from 'lib/devicePlatform';
// These tests are of the OWL3 detection, which is off in the app for now (lib/devicePlatform.js).
beforeAll(() => setOwl3Detection(true));
afterAll(() => setOwl3Detection(false));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const connected = (extra = {}) => ({
  ...owlState(undefined, { type: '@@INIT' }),
  isConnected: true, uuid: 'u', targetId: 'a', connections: [{ id: 'a', name: 'OWL-MIDI-1' }], ...extra
});
const mount = state => {
  window.navigator.requestMIDIAccess = () => {};
  const store = createStore((s = { owlState: state }) => s);
  return render(<Provider store={store}><OwlControl patch={{ _id: 'p1' }} loadButton storeButton connectButton={false} /></Provider>);
};

describe('OwlControl platform question', () => {
  it('asks OWL2 or OWL3 when the device does not say, then loads', () => {
    const { container } = mount(connected());
    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent === 'Load'));
    expect(actions.loadAndRunPatchOnDevice).not.toHaveBeenCalled();
    expect(container.querySelector('.platform-question')).not.toBeNull();
    fireEvent.click(container.querySelector('.platform-owl3'));
    expect(actions.loadAndRunPatchOnDevice).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.platform-question')).toBeNull();
  });

  it('does not ask when the firmware names the product', () => {
    const { container } = mount(connected({ firmWareVersion: 'OWL Modular v21.2' }));
    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent === 'Load'));
    expect(container.querySelector('.platform-question')).toBeNull();
    expect(actions.loadAndRunPatchOnDevice).toHaveBeenCalledTimes(1);
  });
});

// The Play tab's short form (compact) and the header's buttons (buttonsOnly).
describe('OwlControl compact and buttonsOnly', () => {
  const show = (state, props) => {
    const store = createStore((s = { owlState: state }) => s);
    return render(<Provider store={store}><OwlControl patch={{ _id: 'p1' }} connectButton={false} {...props} /></Provider>);
  };
  const playing = connected({
    firmWareVersion: 'Lich v22.6.1', presets: [{ slot: 0, name: 'ModalPlate' }], activePresetSlot: 0,
    status: [['CPU', '84%'], ['MEMORY', '938.67 KB']], usage: { cpu: 84, mem: 961200 }
  });

  it('says what is loaded on which firmware, and CPU/MEM, without the UUID', () => {
    const text = show(playing, { compact: true }).container.querySelector('.owl-device-stats').textContent;
    expect(text).toContain('ModalPlate loaded on Lich v22.6.1');
    expect(text).toContain('CPU/MEM:84% / 939KB');
    expect(text).not.toMatch(/UUID|Loaded Patch|MEMORY/);
  });

  it('says only what is loaded when the firmware is not known', () => {
    const text = show({ ...playing, firmWareVersion: null }, { compact: true }).container.querySelector('.owl-device-stats').textContent;
    expect(text).toContain('ModalPlate loaded');
    expect(text).not.toContain(' on ');
  });

  it('has no Load or Store of its own on the Play tab', () => {
    expect(show(playing, { compact: true }).container.querySelector('.device-load')).toBeNull();
  });

  it('keeps the full form on the device page', () => {
    const text = show(playing, { disconnectButton: true }).container.querySelector('.owl-device-stats').textContent;
    expect(text).toContain('Loaded Patch:ModalPlate');
    expect(text).toContain('Device UUID:u');
  });

  it('shows only Load and Store in the header, and does not poll the device', () => {
    const { container, unmount } = show(playing, { buttonsOnly: true, loadButton: true, storeButton: true });
    expect([...container.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Load', 'Store']);
    expect(container.querySelector('.owl-device-stats')).toBeNull();
    unmount();
    expect(owl.pollStatus).not.toHaveBeenCalled();
    expect(owl.pollStatusStop).not.toHaveBeenCalled();
  });

  it('shows nothing in the header when no device is connected', () => {
    const c = show({ ...playing, isConnected: false }, { buttonsOnly: true, loadButton: true, storeButton: true });
    expect(c.container.querySelectorAll('button').length).toBe(0);
  });
});

describe('formatMem', () => {
  it('rounds to KB, and to a tenth of a MB from a megabyte on', async () => {
    const { formatMem } = await import('./OwlControl');
    expect([961200, 1024, 1048576, 1258291].map(formatMem)).toEqual(['939KB', '1KB', '1MB', '1.2MB']);
  });
});
