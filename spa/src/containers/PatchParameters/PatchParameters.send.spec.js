// @vitest-environment jsdom
// issue105: a knob or a button on the Play tab sends its new value to the emulated patch and, when a device is connected, to the device.
import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore, combineReducers } from 'redux';
import webAudioPatchParameters from 'reducers/webAudioPatchParameters';

const setParameter = vi.fn();
vi.mock('lib/owlCmd', () => ({ setParameter: (...a) => setParameter(...a) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }) }));
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return {
    setWebAudioPatchParameter: parameter => ({ type: 'SET_WEB_AUDIO_PATCH_PARAMETER', parameter }),
    setMIDIPatchParameter: parameter => ({ type: 'SET_MIDI_PATCH_PARAMETER', parameter }),
    fetchPatchJavaScriptFile: a, setWebAudioPatch: a, setPatchPlaying: a, resetWebAudioPatch: a, connectToOwl: a,
  };
});
vi.mock('components', () => ({ IconButton: () => null }));
// The real knob is dragged and the real button pressed; these stand-ins call the same props at the same values.
vi.mock('./FloatParameter/FloatParameter', () => ({
  default: ({ id, onParamValueChange }) => (
    <button className={'knob-' + id} onClick={() => onParamValueChange(Math.round(50 * 1.27), 50)} />),
}));
vi.mock('./BoolParameter/BoolParameter', () => ({
  default: ({ id, onPushButtonDown, onPushButtonUp }) => (
    <button className={'btn-' + id} onMouseDown={onPushButtonDown} onMouseUp={onPushButtonUp} />),
}));
vi.mock('containers', async () => ({
  PatchParameters: (await import('./PatchParameters')).default,
  OwlControl: () => <div />, MidiKeyboard: () => <div />, PlayDisplays: () => <div />,
}));
vi.mock('../PatchPreview/MyDevices', () => ({ default: () => <div /> }));
vi.mock('../PatchPreview/BuildStatus', () => ({ default: () => <div /> }));
vi.mock('../PatchPreview/ReportRun', () => ({ default: () => <div /> }));
vi.mock('../PatchPreview/TargetDevicePicker', () => ({ default: () => <div /> }));

import PatchPreview from '../PatchPreview/PatchPreview';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const parameters = [
  { id: 2, name: 'Gain', io: 'input', type: 'float' },
  { id: 80, name: 'Hit', io: 'input', type: 'bool' },
];

let instance;
const mount = (isConnected) => {
  const store = createStore(combineReducers({
    owlState: (s = { isConnected, connections: [] }) => s,
    patchJavaScript: (s = {}) => s,
    webAudioPatch: (s = { isReady: true, isPlaying: true, instance }) => s,
    webAudioPatchParameters,
  }));
  return render(<Provider store={store}>
    <PatchPreview patch={patch} parameters={parameters} detailsState={{ showingPlay: true }} />
  </Provider>);
};
const q = (c, sel) => c.container.querySelector(sel);

beforeEach(() => {
  setParameter.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  instance = { update: vi.fn(), clearInput() {}, disconnectFromOutput() {}, connectToOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}) };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe.each([['without a device', false], ['with a device', true]])('PatchParameters %s', (_, connected) => {
  it('sends a moved knob to the emulated patch as a number from 0 to 1', () => {
    const c = mount(connected);
    fireEvent.click(q(c, '.knob-2'));
    expect(instance.update).toHaveBeenCalledTimes(1);
    const [id, value] = instance.update.mock.calls[0];
    expect(id).toBe(2);
    expect(value).toBe(0.5);
    expect(Number.isNaN(value)).toBe(false);
  });

  it('sends the same knob position again after it was stored, so a stored value does not win', () => {
    const c = mount(connected);
    fireEvent.click(q(c, '.knob-2'));
    expect(instance.update).toHaveBeenLastCalledWith(2, 0.5);
  });

  it('sends a button press as 1 and its release as 0', () => {
    const c = mount(connected);
    fireEvent.mouseDown(q(c, '.btn-80'));
    expect(instance.update).toHaveBeenLastCalledWith(80, 1);
    fireEvent.mouseUp(q(c, '.btn-80'));
    expect(instance.update).toHaveBeenLastCalledWith(80, 0);
    expect(instance.update).toHaveBeenCalledTimes(2);
  });

  it(connected ? 'also sends the knob and the button to the device with their values' : 'does not touch the device', () => {
    const c = mount(connected);
    fireEvent.click(q(c, '.knob-2'));
    fireEvent.mouseDown(q(c, '.btn-80'));
    fireEvent.mouseUp(q(c, '.btn-80'));
    if (!connected) return expect(setParameter).not.toHaveBeenCalled();
    expect(setParameter.mock.calls.map(([p]) => [p.id, p.value, p.press])).toEqual([
      [2, 64, undefined], [80, 4095, 1], [80, 0, 0],
    ]);
  });
});
