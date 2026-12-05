// issue68: the message box beside SHARE says why the patch failed to load or to play, and is empty otherwise.
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

const initPatchAudio = vi.fn();
vi.mock('lib/owlCmd', () => ({ setParameter: () => {} }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true, initPatchAudio: (...a) => initPatchAudio(...a) } }));
vi.mock('containers', () => ({
  PatchParameters: () => <div />, OwlControl: () => <div />, MidiKeyboard: () => <div />, PlayDisplays: () => <div />,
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
import patchJavaScript from '../../reducers/patchJavaScript';
import { loadFailureMessage } from '../../actions/fetchPatchJavaScriptFile';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const base = { owlState: { isConnected: false, connections: [] }, webAudioPatchParameters: [],
  webAudioPatch: { isReady: false, isPlaying: false, instance: null } };

const mount = (webAudioPatch = base.webAudioPatch) => {
  const store = createStore((state, action) => ({ ...state, patchJavaScript: patchJavaScript(state.patchJavaScript, action) }),
    { ...base, webAudioPatch, patchJavaScript: patchJavaScript(undefined, {}) });
  const c = render(<Provider store={store}><PatchPreview patch={patch} parameters={[]} detailsState={{ showingPlay: true }} /></Provider>);
  return { store, box: () => c.container.querySelector('.play-buttons .play-message'), ...c };
};

afterEach(() => { cleanup(); initPatchAudio.mockReset(); });

describe('the Play tab message box', () => {
  // issue73: the box is the last item of the row, at the far right after SHARE
  it('is the last item of the row of buttons, after SHARE', () => {
    const { container, box } = mount();
    const row = container.querySelector('.play-buttons');
    expect(row.lastElementChild).toBe(box());
    expect(box().previousElementSibling.className).toBe('share-button');
    expect(box().previousElementSibling.textContent).toBe('SHARE');
  });

  it('says Press SOUND to play before SOUND is on, and is empty once the sound is on', () => {
    const { box } = mount();
    expect(box()).not.toBeNull();
    expect(box().textContent).toBe('Press SOUND to play');
    expect(box().classList.contains('error')).toBe(false);
    cleanup();
    const playing = mount({ isReady: true, isPlaying: true, instance: { disconnectFromOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}) } });
    expect(playing.box().textContent).toBe('');
  });

  it('is replaced by an error, which is marked as one', () => {
    const { store, box } = mount();
    act(() => { store.dispatch({ type: 'FAILED_PATCH_JAVASCRIPT', message: 'The patch failed to load: the server answered 404.' }); });
    expect(box().textContent).toBe('The patch failed to load: the server answered 404.');
    expect(box().classList.contains('error')).toBe(true);
    expect(box().textContent).not.toContain('Press SOUND');
  });

  it('says the patch failed to load, with the reason, and SOUND stops waiting', () => {
    const { store, box, container } = mount();
    act(() => { store.dispatch({ type: 'REQUEST_PATCH_JAVASCRIPT' }); });
    act(() => { store.dispatch({ type: 'FAILED_PATCH_JAVASCRIPT', message: loadFailureMessage(new Error('HTTP 404')) }); });
    expect(box().textContent).toBe('The patch failed to load: the server answered 404 (it has no web build).');
    expect(container.querySelector('.toggle-sound').disabled).toBe(false);
    act(() => { store.dispatch({ type: 'REQUEST_PATCH_JAVASCRIPT' }); });
    expect(box().textContent).toBe('Press SOUND to play');
  });

  it('words a network failure and a server error', () => {
    expect(loadFailureMessage(new TypeError('Failed to fetch'))).toBe('The patch failed to load: the server could not be reached.');
    expect(loadFailureMessage(new Error('HTTP 500'))).toBe('The patch failed to load: the server answered 500.');
  });

  it('says the sound could not be started when the audio cannot be created', () => {
    initPatchAudio.mockImplementation(() => { throw new Error('no web audio api'); });
    const { store, box } = mount();
    act(() => { store.dispatch({ type: 'LOADED_PATCH_JAVASCRIPT', patchId: '1' }); });
    expect(box().textContent).toBe('The sound could not be started: no web audio api.');
  });

  it('says the patch failed to load in the browser when the worklet rejects it', async () => {
    initPatchAudio.mockImplementation(() => ({ ready: Promise.reject(new Error('compile error')) }));
    const { store, box } = mount();
    await act(async () => { store.dispatch({ type: 'LOADED_PATCH_JAVASCRIPT', patchId: '1' }); });
    expect(box().textContent).toBe('The patch failed to load in the browser: compile error.');
  });

  it('says the sound could not be started when the output cannot be connected, and clears on the next try', () => {
    const instance = { disconnectFromOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}) };
    instance.connectToOutput = vi.fn(() => { throw new Error('context closed'); });
    const { box, container } = mount({ isReady: true, isPlaying: false, instance });
    fireEvent.click(container.querySelector('.toggle-sound'));
    expect(box().textContent).toBe('The sound could not be started: context closed.');
    instance.connectToOutput = vi.fn();
    fireEvent.click(container.querySelector('.toggle-sound'));
    expect(box().textContent).toBe('Press SOUND to play');
  });
});
