// issue76: one minus, to the right of the meter above the selector, collapses and restores both the audio player and the
// meter on the Play tab. issue116: collapsed, the row folds to the right and leaves only that button, a plus. issue114: the
// Compare tab's row is the same.
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: () => {} }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', async () => ({
  PatchParameters: () => <div />, OwlControl: () => <div />, MidiKeyboard: () => <div />,
  PlayDisplays: (await vi.importActual('../PlayDisplays/PlayDisplays')).default,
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
import { MINIMISE_LABEL, RESTORE_LABEL } from '../PlayDisplays/PlayDisplays';
import { MINUS_PATH, PLUS_PATH } from 'components/MinusButton/MinusButton';

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const instance = {
  disconnectFromOutput() {}, connectToOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}),
  onMeter: vi.fn(() => () => {}), onScope: vi.fn(() => () => {}),
};
const mount = (detailsState, isPlaying = true) => {
  const tree = playing => (
    <Provider store={createStore(s => s, { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
      webAudioPatch: { isReady: true, isPlaying: playing, instance } })}>
      <PatchPreview patch={patch} parameters={[]} detailsState={detailsState} />
    </Provider>);
  return render(tree(isPlaying));
};
const q = (c, sel) => c.container.querySelector(sel);
const minus = c => q(c, '.play-display-minimise');

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('the Play tab minus', () => {
  it('stands to the right of the meter, above the selector, in the row with the audio player', () => {
    const c = mount({ showingPlay: true });
    const row = q(c, '.play-meter-row');
    expect([...row.children].map(k => k.className.split(' ')[0])).toEqual(['audio-input-selector', 'play-displays']);
    const side = q(c, '.play-display-side');
    expect([...side.children].map(k => k.className.split(' ')[0])).toEqual(['play-display-minimise', 'play-display-select', 'play-display-select', 'play-display-select']);
    expect(side.previousElementSibling.tagName).toBe('CANVAS');
    expect(row.querySelectorAll('.play-display-minimise').length).toBe(1);
  });

  for(const tab of ['showingPlay', 'showingCompare']){
    it('collapses the audio player and the meter to the right, leaving only a plus, and expands them (issue116, ' + tab + ')', () => {
      const c = mount({ [tab]: true });
      expect(q(c, '.mini-player')).not.toBeNull();
      expect(q(c, '#play-meter-canvas')).not.toBeNull();
      expect(minus(c).getAttribute('aria-label')).toBe(MINIMISE_LABEL);
      expect(minus(c).querySelector('path').getAttribute('d')).toBe(MINUS_PATH);
      fireEvent.click(minus(c));
      const row = q(c, '.play-meter-row');
      expect(row.classList.contains('play-meter-collapsed')).toBe(true);
      expect(row.style.justifyContent).toBe('flex-end');
      expect(q(c, '.mini-player')).toBeNull();
      expect(q(c, 'canvas')).toBeNull();
      expect(q(c, '.play-display-select')).toBeNull();
      // the only control left in the row is the restore button, at its right end
      expect([...row.querySelectorAll('button')]).toEqual([minus(c)]);
      expect(row.lastElementChild).toBe(minus(c));
      expect(minus(c).getAttribute('aria-expanded')).toBe('false');
      expect(minus(c).getAttribute('aria-label')).toBe(RESTORE_LABEL);
      expect(minus(c).querySelector('path').getAttribute('d')).toBe(PLUS_PATH);
      fireEvent.click(minus(c));
      expect(q(c, '.play-meter-row').classList.contains('play-meter-collapsed')).toBe(false);
      expect(q(c, '.mini-player')).not.toBeNull();
      expect(q(c, '#play-meter-canvas')).not.toBeNull();
      expect(q(c, '.play-display-select')).not.toBeNull();
      expect(minus(c).getAttribute('aria-expanded')).toBe('true');
      expect(minus(c).querySelector('path').getAttribute('d')).toBe(MINUS_PATH);
    });
  }

  it('keeps the same audio element while collapsed, so the input goes on playing', () => {
    const c = mount({ showingPlay: true });
    const audio = q(c, '#patch-test-audio');
    fireEvent.click(minus(c));
    expect(q(c, '#patch-test-audio')).toBe(audio);
    fireEvent.click(minus(c));
    expect(q(c, '#patch-test-audio')).toBe(audio);
  });

  it('keeps the audio input where it was while collapsed: the next input is still the one chosen', () => {
    const c = mount({ showingPlay: true });
    fireEvent.click(q(c, '.mini-player-next'));
    const chosen = q(c, '.mini-player-track').textContent;
    expect(chosen).not.toBe('No input');
    fireEvent.click(minus(c));
    expect(q(c, '#patch-test-audio')).not.toBeNull();
    fireEvent.click(minus(c));
    expect(q(c, '.mini-player-track').textContent).toBe(chosen);
  });

  it('shows the audio player with the sound off and on, and hides it only when the row is minimised (issue99)', () => {
    for(const isPlaying of [false, true]){
      const c = mount({ showingPlay: true }, isPlaying);
      expect(q(c, '.mini-player')).not.toBeNull();
      fireEvent.click(minus(c));
      expect(q(c, '.mini-player')).toBeNull();
      fireEvent.click(minus(c));
      expect(q(c, '.mini-player')).not.toBeNull();
      cleanup();
    }
  });

  it('draws the restored meter with the sound off (issue100)', () => {
    const ctx = { fillRect: vi.fn(), beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const c = mount({ showingPlay: true }, false);
    fireEvent.click(minus(c));
    expect(q(c, 'canvas')).toBeNull();
    fireEvent.click(minus(c));
    expect(q(c, '#play-meter-canvas')).not.toBeNull();
    expect(q(c, '#play-meter-canvas').dataset.draws).toBe('1');
  });

  it('gives the Compare tab the same minus beside its meter (issue114)', () => {
    const c = mount({ showingCompare: true });
    expect(q(c, '.mini-player')).not.toBeNull();
    expect(c.container.querySelectorAll('.play-display-minimise').length).toBe(1);
  });
});
