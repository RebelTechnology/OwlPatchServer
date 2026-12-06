// issue117: switching between the Compare and Play tabs keeps the sound on, in both directions: the output stays
// connected, nothing sets the sound off, and the button reads STOP. issue118: the keyboard mode stays the same.
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: () => {}, sendNoteOn: vi.fn(), sendNoteOff: vi.fn(), sendPitchBend: vi.fn(), sendControlChange: vi.fn() }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }), subscribeMidiInput: () => () => {} }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('components', () => ({ IconButton: () => null }));
vi.mock('containers', async () => ({
  PatchParameters: (await import('../PatchParameters/PatchParameters')).default,
  OwlControl: () => <div />,
  MidiKeyboard: (await import('../MidiKeyboard/MidiKeyboard')).default,
  PlayDisplays: () => <div className="play-displays" />,
}));
vi.mock('./MyDevices', () => ({ default: () => <div /> }));
vi.mock('./BuildStatus', () => ({ default: () => <div /> }));
vi.mock('./ReportRun', () => ({ default: () => <div /> }));
vi.mock('./TargetDevicePicker', () => ({ default: () => <div /> }));
// The real Compare, with a second patch it can load.
const gain = () => ({ gain: { value: 1, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} });
const second = { connectToOutput: vi.fn(), disconnectFromOutput: vi.fn(), close: vi.fn(), getParameter: () => 0, update: vi.fn(), processMidi() {} };
second.ready = Promise.resolve(second);
vi.mock('lib/webAudio', () => ({ default: { initPatchAudio: () => second, webAudioApiIsAvailable: () => true } }));
vi.mock('utils/apiRequest', () => ({ default: path => {
  const res = (body, text) => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(body), text: () => Promise.resolve(text) });
  if (path === '/patches') return res({ result: [{ name: 'Other', seoName: 'Other' }] });
  if (path.includes('seoName=Other')) return res({ result: { _id: 'b1', name: 'Other', jsAvailable: true, outputs: 2, parameters: [] } });
  return res(null, 'source');
} }));
const setPatchPlaying = vi.fn(playing => ({ type: 'PLAYING', playing }));
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return {
    setWebAudioPatchParameter: a, setMIDIPatchParameter: a,
    fetchPatchJavaScriptFile: a, setWebAudioPatch: a, setPatchPlaying: (...x) => setPatchPlaying(...x), resetWebAudioPatch: a, connectToOwl: a,
  };
});

import { waitFor } from '@testing-library/react';
import PatchPreview from './PatchPreview';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const parameters = [{ id: 2, name: 'Gain', io: 'input', type: 'float' }];
const instance = {
  audioContext: { destination: 'speakers', currentTime: 0, createGain: gain }, addMirror: () => () => {},
  disconnectFromOutput: vi.fn(), connectToOutput: vi.fn(), getParameter: () => 0, close() {}, processMidi: vi.fn(),
  createRecordingStream: () => ({}), onMeter: () => () => {}, onScope: () => () => {},
};
const state = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
  webAudioPatch: { isReady: true, isPlaying: true, instance } };

const tree = detailsState => (
  <Provider store={createStore(s => s, state)}>
    <PatchPreview patch={patch} parameters={parameters} detailsState={detailsState} />
  </Provider>);

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('switching between the Play and Compare tabs (issue117)', () => {
  const cases = [['Play', 'Compare', { showingPlay: true }, { showingCompare: true }],
    ['Compare', 'Play', { showingCompare: true }, { showingPlay: true }]];
  cases.forEach(([from, to, a, b]) => {
    it('keeps the sound on going from ' + from + ' to ' + to, () => {
      const { container, rerender } = render(tree(a));
      expect(container.querySelector('.toggle-sound').textContent).toBe('STOP');
      rerender(tree(b));
      expect(instance.disconnectFromOutput).not.toHaveBeenCalled();
      expect(setPatchPlaying).not.toHaveBeenCalled();
      expect(container.querySelector('.toggle-sound').textContent).toBe('STOP');
      expect(container.querySelector('.toggle-sound').getAttribute('aria-pressed')).toBe('true');
      rerender(tree(a));
      expect(instance.disconnectFromOutput).not.toHaveBeenCalled();
      expect(setPatchPlaying).not.toHaveBeenCalled();
    });
  });

  // The bug: the compare's own cleanup ran after the page had connected the first patch to the speakers again, and
  // disconnected it: the sound stopped.
  it('keeps the first patch connected to the speakers when leaving a running compare for the Play tab', async () => {
    const { container, rerender } = render(tree({ showingCompare: true }));
    await waitFor(() => expect(container.querySelector('[data-seo-name="Other"]')).not.toBeNull());
    fireEvent.click(container.querySelector('[data-seo-name="Other"]'));
    await waitFor(() => expect(container.querySelector('.compare-active')).not.toBeNull());
    const calls = [];
    instance.connectToOutput.mockImplementation(o => calls.push(['connect', o.destination || 'speakers']));
    instance.disconnectFromOutput.mockImplementation(() => calls.push(['disconnect']));
    rerender(tree({ showingPlay: true }));
    expect(second.close).toHaveBeenCalled();
    expect(calls[calls.length - 1]).toEqual(['connect', 'speakers']);
    expect(setPatchPlaying).not.toHaveBeenCalled();
    expect(container.querySelector('.toggle-sound').textContent).toBe('STOP');
    instance.connectToOutput.mockReset();
    instance.disconnectFromOutput.mockReset();
  });

  it('still stops the sound when the page leaves both tabs', () => {
    const { rerender } = render(tree({ showingPlay: true }));
    rerender(tree({ showingAbout: true }));
    expect(instance.disconnectFromOutput).toHaveBeenCalled();
    expect(setPatchPlaying).toHaveBeenCalledWith(false);
  });
});

describe('the keyboard mode between the Play and Compare tabs (issue118)', () => {
  const pressed = c => [...c.querySelectorAll('.midi-keyboard-mode-icon')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.getAttribute('aria-label'));

  it('is the same after switching tabs, in both directions', () => {
    const { container, rerender } = render(tree({ showingPlay: true }));
    expect(pressed(container)).toEqual(['MIDI']);
    fireEvent.click(container.querySelector('[aria-label="Saw"]'));
    expect(pressed(container)).toEqual(['Saw']);
    rerender(tree({ showingCompare: true }));
    expect(pressed(container)).toEqual(['Saw']);
    fireEvent.click(container.querySelector('[aria-label="Sine"]'));
    rerender(tree({ showingPlay: true }));
    expect(pressed(container)).toEqual(['Sine']);
  });

  it('is kept while the keyboard is collapsed and restored, and then on the other tab', () => {
    const { container, rerender } = render(tree({ showingPlay: true }));
    fireEvent.click(container.querySelector('[aria-label="Sine"]'));
    fireEvent.click(container.querySelector('.midi-keyboard-minimise'));
    fireEvent.click(container.querySelector('.midi-keyboard-restore'));
    expect(pressed(container)).toEqual(['Sine']);
    rerender(tree({ showingCompare: true }));
    expect(pressed(container)).toEqual(['Sine']);
  });
});
