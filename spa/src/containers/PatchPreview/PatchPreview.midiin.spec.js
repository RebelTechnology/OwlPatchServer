// issue96: MIDI from a controller goes to the connected device, but not on the Compare tab, and the device's own ports are skipped.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

const owlMock = vi.hoisted(() => ({
  setParameter: () => {}, sendNoteOn: vi.fn(), sendNoteOff: vi.fn(), sendPitchBend: vi.fn(), sendControlChange: vi.fn(),
}));
const midiMock = vi.hoisted(() => ({ options: null }));
vi.mock('lib/owlCmd', () => owlMock);
vi.mock('lib/webMidiInput', () => ({
  midiIsAvailable: () => true,
  enableMidi: (get, options) => { midiMock.options = options; return Promise.resolve({ close() {} }); },
}));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', () => ({
  PatchParameters: () => <div />, OwlControl: () => <div />, MidiKeyboard: () => <div />,
  PlayDisplays: () => <div className="play-displays" />,
}));
vi.mock('./MyDevices', () => ({ default: () => <div /> }));
vi.mock('./BuildStatus', () => ({ default: () => <div /> }));
vi.mock('./ReportRun', () => ({ default: () => <div /> }));
vi.mock('./TargetDevicePicker', () => ({ default: () => <div /> }));
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return { fetchPatchJavaScriptFile: a, setWebAudioPatch: a, setPatchPlaying: a, resetWebAudioPatch: a, connectToOwl: a };
});

import PatchPreview from './PatchPreview';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
let store;
const mount = (isConnected) => {
  const state = {
    owlState: { isConnected, connections: [{ id: 'x', connectedMidiInputPort: { id: 'in1', name: 'OWL-MIDI-1' }, connectedMidiOutputPort: { id: 'out1', name: 'OWL-MIDI-1' } }] },
    patchJavaScript: {}, webAudioPatchParameters: [],
    webAudioPatch: { isReady: true, isPlaying: true, instance: { getParameter: () => 0, close() {}, disconnectFromOutput() {}, connectToOutput() {}, processMidi() {} } },
  };
  store = createStore((s, a) => (a.type === 'UNPLUG' ? { ...s, owlState: { ...s.owlState, isConnected: false } } : s), state);
  const ui = detailsState => <Provider store={store}><PatchPreview patch={patch} parameters={[]} detailsState={detailsState} /></Provider>;
  const c = render(ui({ showingPlay: true }));
  fireEvent.click(c.container.querySelector('.toggle-midi'));
  c.toCompare = () => c.rerender(ui({ showingCompare: true }));
  return c;
};

beforeEach(() => { vi.clearAllMocks(); midiMock.options = null; });
afterEach(cleanup);

describe('controller MIDI to the device', () => {
  it('sends notes, CC and pitch bend to a connected device', async () => {
    mount(true);
    await waitFor(() => expect(midiMock.options).not.toBeNull());
    const { sendToDevice } = midiMock.options;
    sendToDevice(0x90, 60, 100);
    sendToDevice(0x90, 60, 0);
    sendToDevice(0x80, 62, 40);
    sendToDevice(0xB0, 1, 50);
    sendToDevice(0xB0, 74, 20);
    sendToDevice(0xE0, 0x7F, 0x7F);
    expect(owlMock.sendNoteOn).toHaveBeenCalledWith(60, 100);
    expect(owlMock.sendNoteOff).toHaveBeenCalledWith(60, 0);
    expect(owlMock.sendNoteOff).toHaveBeenCalledWith(62, 40);
    expect(owlMock.sendControlChange).toHaveBeenCalledWith(1, 50);
    expect(owlMock.sendControlChange).toHaveBeenCalledWith(74, 20);
    expect(owlMock.sendPitchBend).toHaveBeenCalledWith(16383);
  });

  it('sends nothing without a device, or on the Compare tab', async () => {
    mount(true);
    await waitFor(() => expect(midiMock.options).not.toBeNull());
    act(() => { store.dispatch({ type: 'UNPLUG' }); });
    midiMock.options.sendToDevice(0x90, 60, 100);
    cleanup();
    midiMock.options = null;
    const c = mount(true);
    await waitFor(() => expect(midiMock.options).not.toBeNull());
    c.toCompare();
    midiMock.options.sendToDevice(0x90, 60, 100);
    expect(owlMock.sendNoteOn).not.toHaveBeenCalled();
  });

  it('recognises the connected device ports by id or name', async () => {
    mount(true);
    await waitFor(() => expect(midiMock.options).not.toBeNull());
    const { isDevicePort } = midiMock.options;
    expect(isDevicePort({ id: 'in1', name: 'whatever' })).toBe(true);
    expect(isDevicePort({ id: 'other', name: 'OWL-MIDI-1' })).toBe(true);
    expect(isDevicePort({ id: 'c1', name: 'Keystation' })).toBe(false);
  });
});
