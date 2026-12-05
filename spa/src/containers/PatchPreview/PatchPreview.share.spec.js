import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

const setParameter = vi.fn();
const enableMidi = vi.fn(() => Promise.resolve({ close() {} }));

vi.mock('lib/owlCmd', () => ({ setParameter: (...a) => setParameter(...a) }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: (...a) => enableMidi(...a) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', () => ({
  PatchParameters: ({ values }) => <div className="params" data-values={JSON.stringify(values)} />,
  OwlControl: () => <div />, MidiKeyboard: () => <div />, PlayDisplays: () => <div />,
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

const parameters = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 80, name: 'Push', io: 'input', type: 'bool' },
];
const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };

const initial = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
  webAudioPatch: { isReady: false, isPlaying: false, instance: null } };

const setup = search => {
  window.history.replaceState(null, '', '/patch/Foo' + search);
  const store = createStore((state, action) => action.type === 'CONNECT'
    ? { ...state, owlState: { isConnected: true, connections: [{ id: 'i1', connectedMidiInputPort: {} }] } }
    : state, initial);
  const c = render(
    <Provider store={store}>
      <PatchPreview patch={patch} parameters={parameters} detailsState={{ showingPlay: true }} />
    </Provider>);
  return { store, ...c };
};

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe('PatchPreview with a shared link', () => {
  it('applies the values and leaves sound and MIDI off', () => {
    const { container } = setup('?p0=64&p1=500&bogus=1&input=gtr-jazz');
    expect(JSON.parse(container.querySelector('.params').dataset.values)).toEqual({ 0: 64, 1: 100 });
    expect(container.querySelector('.enable-sound').textContent).toBe('Enable sound');
    expect(container.querySelector('.enable-midi').textContent).toBe('Enable MIDI');
    expect(enableMidi).not.toHaveBeenCalled();
    expect(setParameter).not.toHaveBeenCalled();
  });

  it('sends all parameters when a device connects', () => {
    const { store } = setup('?p0=100');
    act(() => { store.dispatch({ type: 'CONNECT' }); });
    expect(setParameter.mock.calls.map(c => c[0])).toEqual([{ id: 0, value: 127 }, { id: 1, value: 0 }]);
  });

  it('sends all parameters when MIDI is enabled with a device connected, and none without one', async () => {
    const a = setup('?p1=50');
    await act(async () => { fireEvent.click(a.container.querySelector('.enable-midi')); });
    expect(enableMidi).toHaveBeenCalled();
    expect(setParameter).not.toHaveBeenCalled();
    act(() => { a.store.dispatch({ type: 'CONNECT' }); });
    setParameter.mockClear();
    cleanup();

    const b = setup('?p1=50');
    act(() => { b.store.dispatch({ type: 'CONNECT' }); });
    setParameter.mockClear();
    await act(async () => { fireEvent.click(b.container.querySelector('.enable-midi')); });
    expect(setParameter.mock.calls.map(c => c[0])).toEqual([{ id: 0, value: 0 }, { id: 1, value: 64 }]);
  });
});

describe('Share control', () => {
  it('copies a link with the current values and shows a confirmation', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container } = setup('?p0=30&input=mic');
    await act(async () => { fireEvent.click(container.querySelector('.share-button')); });
    const url = new URL(writeText.mock.calls[0][0]);
    expect(url.pathname).toBe('/patch/Foo');
    expect(url.search).toBe('?p0=30&p1=0&input=mic');
    expect(url.hash).toBe('#Play');
    expect(container.querySelector('.share-url').value).toBe(url.href);
    expect(container.querySelector('.share-message').textContent).toMatch(/copied/i);
  });
});
