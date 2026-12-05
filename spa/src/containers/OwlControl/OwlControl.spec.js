import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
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
import owlState from 'reducers/owlState';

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
