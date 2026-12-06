import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: () => {} }));
const midiClose = vi.fn();
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close: (...a) => midiClose(...a) }) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', () => ({
  PatchParameters: () => <div className="params" />,
  OwlControl: () => <div className="owl-control" />, MidiKeyboard: ({ emulatorOnly }) => <div className="midi-keyboard" data-emulator-only={String(!!emulatorOnly)} />,
  // The meter, scope and frequency graph of the Play tab.
  PlayDisplays: () => <div className="play-displays"><canvas className="vu-meter" /><canvas className="scope" /></div>,
}));
vi.mock('./MyDevices', () => ({ default: () => <div /> }));
vi.mock('./BuildStatus', () => ({ default: () => <div /> }));
vi.mock('./ReportRun', () => ({ default: () => <div /> }));
vi.mock('./TargetDevicePicker', () => ({ default: () => <div /> }));
vi.mock('./Compare', () => ({ default: ({ sideA }) => <div className="compare">{sideA}</div> }));
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return { fetchPatchJavaScriptFile: a, setWebAudioPatch: a, setPatchPlaying: a, resetWebAudioPatch: a, connectToOwl: a };
});

import PatchPreview from './PatchPreview';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const instance = { disconnectFromOutput: vi.fn(), connectToOutput: vi.fn(), getParameter: () => 0, close() {}, createRecordingStream: () => ({ stream: {}, release() {} }) };
const state = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
  webAudioPatch: { isReady: true, isPlaying: true, instance } };

const show = (detailsState, overrides = {}) => render(
  <Provider store={createStore(s => s, { ...state, ...overrides })}>
    <PatchPreview patch={patch} parameters={[]} detailsState={detailsState} />
  </Provider>);

afterEach(cleanup);

describe('PatchPreview tabs', () => {
  it('both the Play and the Compare tab have the meters (issue114)', () => {
    const play = show({ showingPlay: true });
    expect(play.container.querySelector('.play-meter-row .play-displays')).not.toBeNull();
    expect(play.container.querySelector('.compare')).toBeNull();
    cleanup();

    const compare = show({ showingCompare: true });
    expect(compare.container.querySelector('.compare')).not.toBeNull();
    expect(compare.container.querySelector('.play-meter-row .play-displays')).not.toBeNull();
  });

  it('the Compare tab\'s bottom row is the Play tab\'s: the audio player, then the meter (issue114)', () => {
    const row = c => [...c.querySelector('.patch-preview-buttons > .play-meter-row').children].map(k => k.className.split(' ')[0]);
    const play = row(show({ showingPlay: true }).container);
    cleanup();
    const compare = row(show({ showingCompare: true }).container);
    expect(play).toEqual(['audio-input-selector', 'play-displays']);
    expect(compare).toEqual(play);
  });

  it('the Compare tab has the sound button and the first patch\'s controls, and the Play tab has no compare', () => {
    const { container } = show({ showingCompare: true });
    expect(container.querySelector('.play-buttons .toggle-sound')).not.toBeNull();
    expect(container.querySelector('.compare .params')).not.toBeNull();
    expect(container.querySelector('.connect-device, .toggle-midi, .record-start')).toBeNull();
  });

  it('the Compare tab has SOUND, the audio input mini player, the parameters, the keyboard and the meters, and not MIDI, CONNECT, SHARE or RECORD (issue69, issue114)', () => {
    const { container } = show({ showingCompare: true });
    expect(container.querySelector('.play-buttons .toggle-sound')).not.toBeNull();
    expect(container.querySelector('.audio-input-selector')).not.toBeNull();
    expect(container.querySelector('.compare .params')).not.toBeNull();
    const keyboard = container.querySelector('.midi-keyboard');
    expect(keyboard).not.toBeNull();
    // the keyboard plays into the emulated patches only: there is no device on this tab
    expect(keyboard.getAttribute('data-emulator-only')).toBe('true');
    expect(container.querySelector('.play-displays')).not.toBeNull();
    expect(container.querySelector('.toggle-midi, .connect-device')).toBeNull();
    expect(container.querySelector('.share-button, .share-link, .share-row')).toBeNull();
    expect(container.querySelector('.record-clip, .record-start')).toBeNull();
    expect([...container.querySelectorAll('button')].map(b => b.textContent.trim())).not.toContain('SHARE');
  });

  it('both tabs show the audio input with the sound off, as the Play tab does (issue99, issue114)', () => {
    const off = { webAudioPatch: { isReady: true, isPlaying: false, instance } };
    expect(show({ showingCompare: true }, off).container.querySelector('.audio-input-selector .mini-player')).not.toBeNull();
    cleanup();
    expect(show({ showingPlay: true }, off).container.querySelector('.audio-input-selector .mini-player')).not.toBeNull();
  });

  // issue94: the two tabs share one layout, in the same order and inside the same wrappers, so they line up.
  it('the Compare tab shares the Play tab\'s layout: the message last in the button row, the player in the same row wrapper (issue94)', () => {
    const play = show({ showingPlay: true }).container;
    const compare = show({ showingCompare: true }).container;
    for(const c of [play, compare]){
      const row = c.querySelector('.play-buttons');
      expect(row.lastElementChild.className).toContain('play-message');
      expect(c.querySelector('.patch-preview-buttons > .play-meter-row > .audio-input-selector .mini-player')).not.toBeNull();
    }
    const order = c => [...c.querySelectorAll('.play-buttons, .params, .midi-keyboard, .play-meter-row')].map(e => e.className.split(' ')[0]);
    expect(order(compare)).toEqual(['play-buttons', 'params', 'midi-keyboard', 'play-meter-row']);
    expect(order(play)).toEqual(['play-buttons', 'params', 'midi-keyboard', 'play-meter-row']);
  });

  it('the Compare tab has the Play tab\'s message, and an error replaces it there too (issue94)', () => {
    const { container } = show({ showingCompare: true }, { patchJavaScript: { error: 'The build failed' }, webAudioPatch: { isReady: false, isPlaying: false } });
    expect(container.querySelector('.play-buttons .play-message.error').textContent).toBe('The build failed');
    cleanup();
    expect(show({ showingCompare: true }, { webAudioPatch: { isReady: false, isPlaying: false } }).container.querySelector('.play-buttons .play-message').textContent).toBe('Press SOUND to play');
  });

  it('the Play tab keeps its keyboard for the device too', () => {
    const { container } = show({ showingPlay: true });
    expect(container.querySelector('.midi-keyboard').getAttribute('data-emulator-only')).toBe('false');
    expect(container.querySelector('.audio-input-selector')).not.toBeNull();
  });

  it('shows neither tab on About or Code', () => {
    const { container } = show({ showingAbout: true });
    expect(container.querySelector('.compare')).toBeNull();
    expect(container.querySelector('.play-buttons')).toBeNull();
  });
});

describe('Play tab controls', () => {
  const labels = c => [...c.querySelectorAll('.play-buttons > button, .play-buttons .record-start')].map(b => b.textContent.trim());

  it('are SOUND, CONNECT, RECORD, RACK and SHARE without a device, and SOUND, MIDI, RECORD, RACK and SHARE with one', () => {
    expect(labels(show({ showingPlay: true }).container)).toEqual(['STOP', 'CONNECT', 'RECORD', 'RACK', 'SHARE']);
    cleanup();
    const connected = { owlState: { isConnected: true, connections: [{ id: 'i1', connectedMidiInputPort: {} }] } };
    expect(labels(show({ showingPlay: true }, connected).container)).toEqual(['STOP', 'MIDI', 'RECORD', 'RACK', 'SHARE']);
  });

  it('has RACK right after RECORD, SHARE after RACK and the message box right after SHARE, all in the one row', () => {
    const row = show({ showingPlay: true }).container.querySelector('.play-buttons');
    const kids = [...row.children].map(k => k.className.split(' ')[0]);
    expect(kids).toEqual(['toggle-sound', 'connect-device', 'record-clip', 'rack-button', 'share-button', 'play-message']);
    expect(row.querySelector('.record-clip').nextElementSibling.textContent).toBe('RACK');
    expect(row.querySelector('.rack-button').nextElementSibling.textContent).toBe('SHARE');
  });

  it('SOUND switches the sound output off and on', () => {
    instance.disconnectFromOutput.mockClear();
    instance.connectToOutput.mockClear();
    const { container } = show({ showingPlay: true });
    const sound = container.querySelector('.toggle-sound');
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(sound);
    expect(instance.disconnectFromOutput).toHaveBeenCalledTimes(1);
    cleanup();
    const off = show({ showingPlay: true }, { webAudioPatch: { isReady: true, isPlaying: false, instance } });
    expect(off.container.querySelector('.toggle-sound').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(off.container.querySelector('.toggle-sound'));
    expect(instance.connectToOutput).toHaveBeenCalledTimes(1);
  });

  it('MIDI switches MIDI on and off', async () => {
    midiClose.mockClear();
    const connected = { owlState: { isConnected: true, connections: [{ id: 'i1', connectedMidiInputPort: {} }] } };
    const { container } = show({ showingPlay: true }, connected);
    const midi = () => container.querySelector('.toggle-midi');
    expect(midi().getAttribute('aria-pressed')).toBe('false');
    await act(async () => { fireEvent.click(midi()); });
    expect(midi().getAttribute('aria-pressed')).toBe('true');
    await act(async () => { fireEvent.click(midi()); });
    expect(midi().getAttribute('aria-pressed')).toBe('false');
    expect(midiClose).toHaveBeenCalledTimes(1);
  });
});
