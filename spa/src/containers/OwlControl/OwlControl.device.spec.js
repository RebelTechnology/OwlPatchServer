import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore, combineReducers, applyMiddleware } from 'redux';
import { thunk } from 'redux-thunk';

const h = vi.hoisted(() => ({ store: null, detected: [], connect: null, disconnect: null }));

vi.mock('actions', async () => ({
  connectToOwl: (await vi.importActual('actions/connectToOwl')).default,
  loadAndRunPatchOnDevice: () => ({ type: 'x' }),
  storePatchInDeviceSlot: () => ({ type: 'x' }),
  setDevicePlatform: () => ({ type: 'x' })
}));
vi.mock('lib/owlCmd', () => ({
  deviceUUID: vi.fn(), pollStatus: vi.fn(), pollStatusStop: vi.fn(), requestDevicePresets: vi.fn(),
  getConnectionIds: () => h.store.getState().owlState.connections.map(c => c.id),
  detectDevices: () => Promise.resolve(h.detected),
  connect: name => h.connect(name),
  disconnect: () => h.disconnect()
}));

import OwlControl from './OwlControl';
import owlState from 'reducers/owlState';

const LONG_ERROR = 'Error: ' + 'patch_program_exception_in_a_very_long_unbroken_error_text_'.repeat(5);
const UUID = '0a1b2c3d-4e5f-6789-abcd-ef0123456789-0a1b2c3d4e5f67890a1b2c3d4e5f6789';

const mount = (props = { disconnectButton: true }) => {
  window.navigator.requestMIDIAccess = () => {};
  h.store = createStore(combineReducers({ owlState }), applyMiddleware(thunk));
  return render(<Provider store={h.store}><OwlControl {...props} /></Provider>);
};
const buttons = c => [...c.querySelectorAll('button')].map(b => b.textContent);
const button = (c, text) => [...c.querySelectorAll('button')].find(b => b.textContent === text);

beforeEach(() => {
  h.detected = [];
  h.connect = name => Promise.resolve({
    isConnected: true, connectionId: 'id-' + (name || 'OWL-MIDI-1'), connectionName: name || 'OWL-MIDI-1', midiInputs: [], midiOutputs: []
  });
  h.disconnect = () => {
    const [id] = h.store.getState().owlState.connections.map(c => c.id);
    h.store.dispatch({ type: 'OWL_CONNECTION_LOST', connectionId: id, targetId: null });
    return true;
  };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('device information', () => {
  it('shows the values as plain text of the page, with no code element', () => {
    const c = mount().container;
    h.store.dispatch({ type: 'RECEIVE_CONNECTION_FROM_OWL', isConnected: true, connectionId: 'a', connectionName: 'OWL-MIDI-1' });
    h.store.dispatch({ type: 'OWL_PROGRAM_ERROR_RECEIVED', programError: LONG_ERROR });
    h.store.dispatch({ type: 'DEVICE_UUID_RECEIVED', uuid: UUID });
    h.store.dispatch({ type: 'OWL_FIRMWARE_VERSION_RECEIVED', firmWare: 'OWL Modular v21.2' });
    return waitFor(() => {
      expect(c.querySelector('code')).toBeNull();
      const values = [...c.querySelectorAll('.owl-device-stats .device-value')].map(v => v.textContent);
      expect(values).toEqual(['OWL Modular v21.2', LONG_ERROR, UUID]);
      const row = [...c.querySelectorAll('.owl-device-stats p')].find(p => p.textContent.startsWith('Device UUID:'));
      expect(row.querySelector('span:not(.device-value)').textContent).toBe('Device UUID:');
    });
  });
});

describe('Disconnect', () => {
  it('is shown only while a device is connected, and returns the page to not connected', async () => {
    const { container } = mount();
    expect(buttons(container)).toEqual(['Connect to Device']);

    fireEvent.click(button(container, 'Connect to Device'));
    await waitFor(() => expect(buttons(container)).toEqual(['Disconnect']));

    fireEvent.click(button(container, 'Disconnect'));
    await waitFor(() => expect(buttons(container)).toEqual(['Connect to Device']));
    expect(h.store.getState().owlState.isConnected).toBe(false);
  });

  it('is not offered where the page does not ask for it', async () => {
    const { container } = mount({ loadButton: true });
    fireEvent.click(button(container, 'Connect to Device'));
    await waitFor(() => expect(h.store.getState().owlState.isConnected).toBe(true));
    expect(buttons(container)).not.toContain('Disconnect');
  });
});

describe('Connect with several devices', () => {
  it('connects at once to the only device', async () => {
    h.detected = ['OWL-MIDI-1'];
    const { container } = mount();
    fireEvent.click(button(container, 'Connect to Device'));
    await waitFor(() => expect(h.store.getState().owlState.connections.map(c => c.name)).toEqual(['OWL-MIDI-1']));
    expect(container.querySelector('.device-choice')).toBeNull();
  });

  it('asks which device, connects none until chosen, then connects the chosen one', async () => {
    h.detected = ['OWL-MIDI-1', 'OWL-MIDI-2'];
    const connected = vi.fn(h.connect);
    h.connect = connected;
    const { container } = mount();
    fireEvent.click(button(container, 'Connect to Device'));
    await waitFor(() => expect(container.querySelector('.device-choice')).not.toBeNull());
    expect([...container.querySelectorAll('.device-choice-option')].map(b => b.textContent)).toEqual(['OWL-MIDI-1', 'OWL-MIDI-2']);
    expect(connected).not.toHaveBeenCalled();
    expect(h.store.getState().owlState.isConnected).toBe(false);

    fireEvent.click(button(container, 'OWL-MIDI-2'));
    await waitFor(() => expect(h.store.getState().owlState.connections.map(c => c.name)).toEqual(['OWL-MIDI-2']));
    expect(connected).toHaveBeenCalledTimes(1);
    expect(connected).toHaveBeenCalledWith('OWL-MIDI-2');
    expect(container.querySelector('.device-choice')).toBeNull();
  });

  it('connects none when the question is cancelled', async () => {
    h.detected = ['OWL-MIDI-1', 'OWL-MIDI-2'];
    const { container } = mount();
    fireEvent.click(button(container, 'Connect to Device'));
    await waitFor(() => expect(container.querySelector('.device-choice')).not.toBeNull());
    fireEvent.click(button(container, 'Cancel'));
    expect(container.querySelector('.device-choice')).toBeNull();
    expect(h.store.getState().owlState.isConnected).toBe(false);
  });
});
