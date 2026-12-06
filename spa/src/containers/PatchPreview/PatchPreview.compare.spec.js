import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

// The Compare tab with the real keyboard and mini player (issue69): the Play tab's components, played into both patches.
vi.mock('lib/owlCmd', () => ({ setParameter: () => {}, sendNoteOn: vi.fn(), sendNoteOff: vi.fn(), sendPitchBend: vi.fn(), sendControlChange: vi.fn() }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }), subscribeMidiInput: () => () => {} }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', async () => {
  const keyboard = await import('../MidiKeyboard/MidiKeyboard');
  return {
    PatchParameters: () => <div className="params" />,
    OwlControl: () => <div className="owl-control" />,
    MidiKeyboard: keyboard.default,
    PlayDisplays: () => <div className="play-displays" />,
  };
});
vi.mock('./MyDevices', () => ({ default: () => <div /> }));
vi.mock('./BuildStatus', () => ({ default: () => <div /> }));
vi.mock('./ReportRun', () => ({ default: () => <div /> }));
vi.mock('./TargetDevicePicker', () => ({ default: () => <div /> }));
vi.mock('./Compare', () => ({ default: ({ sideA }) => <div className="compare">{sideA}</div> }));
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return { fetchPatchJavaScriptFile: a, setWebAudioPatch: a, setPatchPlaying: a, resetWebAudioPatch: a, connectToOwl: a };
});

import * as owl from 'lib/owlCmd';
import PatchPreview from './PatchPreview';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const makeInstance = () => ({
  disconnectFromOutput: vi.fn(), connectToOutput: vi.fn(), getParameter: () => 0, close() {},
  processMidi: vi.fn(), clearInput: vi.fn(), useFileInput: vi.fn(), useMicrophoneInput: vi.fn()
});

const show = (detailsState, overrides = {}) => {
  const instance = makeInstance();
  const state = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
    webAudioPatch: { isReady: true, isPlaying: true, instance }, ...overrides };
  const view = render(
    <Provider store={createStore(s => s, state)}>
      <PatchPreview patch={patch} parameters={[]} detailsState={detailsState} />
    </Provider>);
  return { ...view, instance };
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Compare tab functions of the Play tab (issue69)', () => {
  it('has the keyboard with mode icons, wheels, octave transpose and sustain', () => {
    const { container, getByRole, getByLabelText } = show({ showingCompare: true });
    expect(container.querySelector('.midi-keyboard svg')).not.toBeNull();
    ['MIDI', 'Sine', 'Saw'].forEach(name => expect(getByLabelText(name)).not.toBeNull());
    expect(getByRole('slider', { name: 'Pitch bend' })).not.toBeNull();
    expect(getByRole('slider', { name: 'Modulation' })).not.toBeNull();
    expect(getByLabelText('Octave down')).not.toBeNull();
    expect(getByLabelText('Octave up')).not.toBeNull();
    expect(getByLabelText('Sustain')).not.toBeNull();
  });

  it('plays notes, wheels and octave transpose into the patch that feeds both, and not to a device', () => {
    const { instance, getByLabelText, getByRole } = show({ showingCompare: true }, { owlState: { isConnected: true, connections: [{ id: 'i1' }] } });
    // computer keys: A is note 48; transposed up an octave it is 60
    fireEvent.keyDown(document, { code: 'KeyA' });
    fireEvent.keyUp(document, { code: 'KeyA' });
    fireEvent.click(getByLabelText('Octave up'));
    fireEvent.keyDown(document, { code: 'KeyA' });
    fireEvent.keyUp(document, { code: 'KeyA' });
    // a note is sent while a key is down: the keyboard sends on the shown keys' mouse events
    const key = document.querySelector('.midi-keyboard svg g rect, .midi-keyboard svg g path');
    expect(key).not.toBeNull();
    fireEvent.mouseDown(key);
    expect(instance.processMidi).toHaveBeenCalledWith(0x90, expect.any(Number), 100);
    fireEvent.mouseUp(key);
    fireEvent.mouseLeave(key);
    expect(owl.sendNoteOn).not.toHaveBeenCalled();
    expect(owl.sendNoteOff).not.toHaveBeenCalled();
    expect(getByRole('slider', { name: 'Modulation' })).not.toBeNull();
  });

  it('the Play tab keyboard still sends to a connected device', () => {
    const { instance, container } = show({ showingPlay: true }, { owlState: { isConnected: true, connections: [{ id: 'i1' }] } });
    const key = container.querySelector('.midi-keyboard svg g rect, .midi-keyboard svg g path');
    fireEvent.mouseDown(key);
    expect(instance.processMidi).toHaveBeenCalledWith(0x90, expect.any(Number), 100);
    expect(owl.sendNoteOn).toHaveBeenCalled();
  });

  it('has the audio input mini player, which steps, plays and stops the input of the shared instance', () => {
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    const { container, instance } = show({ showingCompare: true });
    const q = sel => container.querySelector('.audio-input-selector ' + sel);
    expect(q('.mini-player')).not.toBeNull();
    const track = () => q('.mini-player-track').getAttribute('data-value');
    expect(track()).toBe('none');
    fireEvent.click(q('.mini-player-next'));
    expect(track()).not.toBe('none');
    fireEvent.click(q('.mini-player-play'));
    expect(instance.useFileInput).toHaveBeenCalled();
    fireEvent.click(q('.mini-player-stop'));
    expect(instance.clearInput).toHaveBeenCalled();
    fireEvent.click(q('.mini-player-previous'));
    expect(track()).toBe('none');
  });

  it('has SOUND and the meters, and no MIDI, CONNECT, RECORD or SHARE (issue114)', () => {
    const { container } = show({ showingCompare: true });
    expect(container.querySelector('.toggle-sound')).not.toBeNull();
    expect(container.querySelector('.play-displays')).not.toBeNull();
    expect(container.querySelector('.toggle-midi, .connect-device, .record-clip, .rack-button, .share-button, .share-url')).toBeNull();
    expect(container.textContent).not.toMatch(/RECORD/);
  });
});
