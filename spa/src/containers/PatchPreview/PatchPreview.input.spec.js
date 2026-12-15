// The mini player selects and plays the audio input: the loops, the microphone. There is no "No input": stop silences it.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: () => {} }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }) }));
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
import { AUDIO_FILE_INPUTS, MINI_PLAYER_INPUTS, neighbourInput } from './audioInputs';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
let instance;
const mount = (isPlaying = true) => {
  const state = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
    webAudioPatch: { isReady: true, isPlaying, instance } };
  return render(<Provider store={createStore(s => s, state)}>
    <PatchPreview patch={patch} parameters={[]} detailsState={{ showingPlay: true }} />
  </Provider>);
};
const q = (c, sel) => c.container.querySelector(sel);
const track = c => q(c, '.mini-player-track').textContent;
const click = (c, sel) => fireEvent.click(q(c, sel));

let load, play, pause;
beforeEach(() => {
  instance = { clearInput: vi.fn(), useMicrophoneInput: vi.fn(() => Promise.resolve()), useFileInput: vi.fn(),
    disconnectFromOutput() {}, connectToOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}) };
  load = vi.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  pause = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the mini player', () => {
  it('replaces the AUDIO INPUT drop-down, and is on the Play tab with the sound off as well', () => {
    const c = mount();
    expect(q(c, '.mini-player')).not.toBeNull();
    expect(q(c, 'select, #patch-test-source')).toBeNull();
    expect(q(c, '.play-meter-row .mini-player')).not.toBeNull();
    cleanup();
    expect(q(mount(false), '.mini-player')).not.toBeNull();
  });

  it('starts on the first loop, stopped: play on, stop off, and no No input', () => {
    const c = mount();
    expect(track(c)).toBe('Jazz Guitar');
    expect(q(c, '.mini-player-play').disabled).toBe(false);
    expect(q(c, '.mini-player-stop').disabled).toBe(true);
    expect(MINI_PLAYER_INPUTS.map(i => i.value)).not.toContain('none');
    expect(instance.useFileInput).not.toHaveBeenCalled();
  });

  it('steps through each loop and the microphone with next, and back round with previous', () => {
    const c = mount();
    const seen = [track(c)];
    MINI_PLAYER_INPUTS.slice(1).forEach(() => { click(c, '.mini-player-next'); seen.push(track(c)); });
    expect(seen).toEqual(MINI_PLAYER_INPUTS.map(i => i.label));
    expect(seen[seen.length - 1]).toBe('Microphone');
    click(c, '.mini-player-next');
    expect(track(c)).toBe('Jazz Guitar');
    click(c, '.mini-player-previous');
    expect(track(c)).toBe('Microphone');
    expect(neighbourInput('gtr-jazz', -1)).toBe('mic');
    expect(instance.useFileInput).not.toHaveBeenCalled();
  });

  // The title opens a menu of every input.
  const choose = (c, label) => { click(c, '.mini-player-title'); fireEvent.click([...c.container.querySelectorAll('.mini-player .selector-option')].find(o => o.textContent === label)); };
  it('opens a menu of every input from the title, and chooses one with it', () => {
    const c = mount();
    expect(q(c, 'select')).toBeNull();
    expect(q(c, '.mini-player-menu').hidden).toBe(true);
    click(c, '.mini-player-title');
    expect(q(c, '.mini-player-menu').hidden).toBe(false);
    expect([...c.container.querySelectorAll('.mini-player .selector-option')].map(o => o.textContent)).toEqual(MINI_PLAYER_INPUTS.map(i => i.label));
    expect(q(c, '.selector-option[aria-selected="true"]').textContent).toBe('Jazz Guitar');
    fireEvent.click([...c.container.querySelectorAll('.selector-option')].find(o => o.textContent === 'Synth Bass'));
    expect(track(c)).toBe('Synth Bass');
    expect(q(c, '.mini-player-menu').hidden).toBe(true);
    expect(q(c, '.mini-player-play').disabled).toBe(false);
    click(c, '.mini-player-title');
    expect(q(c, '.selector-option[aria-selected="true"]').textContent).toBe('Synth Bass');
    fireEvent.click([...c.container.querySelectorAll('.selector-option')].find(o => o.textContent === 'Microphone'));
    expect(track(c)).toBe('Microphone');
  });

  it('chooses an input from the title with the keyboard', () => {
    const c = mount();
    const title = q(c, '.mini-player-title');
    title.focus();
    fireEvent.keyDown(title, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('Jazz Guitar');
    fireEvent.keyDown(q(c, '.mini-player-menu'), { key: 'ArrowDown' });
    fireEvent.click(document.activeElement);
    expect(track(c)).toBe(MINI_PLAYER_INPUTS[1].label);
    expect(document.activeElement).toBe(title);
  });

  it('changes the input that is playing when it is chosen from the menu', () => {
    const c = mount();
    click(c, '.mini-player-play');
    expect(instance.useFileInput).toHaveBeenCalledTimes(1);
    choose(c, 'Rock Beat');
    expect(track(c)).toBe('Rock Beat');
    expect(instance.useFileInput).toHaveBeenCalledTimes(2);
    expect(q(c, '.mini-player-stop').disabled).toBe(false);
  });

  it.each(AUDIO_FILE_INPUTS.map(i => [i.label, i.value, i.ext]))('plays and stops the loop %s', (label, value, ext) => {
    const c = mount();
    while (q(c, '.mini-player-track').dataset.value !== value) click(c, '.mini-player-next');
    expect(q(c, '#patch-test-audio source').getAttribute('src')).toContain(value + '.' + ext);
    click(c, '.mini-player-play');
    expect(instance.useFileInput).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalled();
    expect(q(c, '.mini-player-play').disabled).toBe(true);
    expect(q(c, '.mini-player-stop').disabled).toBe(false);
    click(c, '.mini-player-stop');
    expect(instance.clearInput).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalled();
    expect(q(c, '.mini-player-play').disabled).toBe(false);
    expect(track(c)).toBe(label);
  });

  it('plays and stops the microphone', async () => {
    const c = mount();
    click(c, '.mini-player-previous');
    expect(track(c)).toBe('Microphone');
    await act(async () => { click(c, '.mini-player-play'); });
    expect(instance.useMicrophoneInput).toHaveBeenCalledTimes(1);
    expect(q(c, '.mini-player-stop').disabled).toBe(false);
    click(c, '.mini-player-stop');
    expect(instance.clearInput).toHaveBeenCalledTimes(1);
    expect(q(c, '.mini-player-play').disabled).toBe(false);
  });

  it('says in the message box when the microphone cannot be used', async () => {
    instance.useMicrophoneInput = vi.fn(() => Promise.reject(new Error('Permission denied')));
    const c = mount();
    click(c, '.mini-player-previous');
    await act(async () => { click(c, '.mini-player-play'); });
    expect(q(c, '.play-message').textContent).toBe('The microphone could not be used: Permission denied.');
    expect(q(c, '.mini-player-play').disabled).toBe(false);
  });

  it('moves to the next input at once while one is playing, and stop silences it', () => {
    const c = mount();
    click(c, '.mini-player-play'); // Jazz Guitar
    click(c, '.mini-player-next'); // Rock Beat, playing
    expect(track(c)).toBe('Rock Beat');
    expect(instance.useFileInput).toHaveBeenCalledTimes(2);
    expect(q(c, '.mini-player-stop').disabled).toBe(false);
    click(c, '.mini-player-stop');
    expect(instance.clearInput).toHaveBeenCalled();
    expect(q(c, '.mini-player-stop').disabled).toBe(true);
    expect(track(c)).toBe('Rock Beat');
  });
});
