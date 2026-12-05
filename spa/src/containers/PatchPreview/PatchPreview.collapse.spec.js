// issue76: one minus, to the right of the meter above the selector, collapses and restores both the audio player and the
// meter on the Play tab. The Compare tab's mini player has no minus.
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

const patch = { _id: '1', seoName: 'Foo', jsAvailable: true, outputs: 2 };
const instance = {
  disconnectFromOutput() {}, connectToOutput() {}, getParameter: () => 0, close() {}, createRecordingStream: () => ({}),
  onMeter: vi.fn(() => () => {}), onScope: vi.fn(() => () => {}),
};
const mount = detailsState => render(
  <Provider store={createStore(s => s, { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
    webAudioPatch: { isReady: true, isPlaying: true, instance } })}>
    <PatchPreview patch={patch} parameters={[]} detailsState={detailsState} />
  </Provider>);
const q = (c, sel) => c.container.querySelector(sel);
const minus = c => q(c, '.play-display-minimise');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the Play tab minus', () => {
  it('stands to the right of the meter, above the selector, in the row with the audio player', () => {
    const c = mount({ showingPlay: true });
    const row = q(c, '.play-meter-row');
    expect([...row.children].map(k => k.className.split(' ')[0])).toEqual(['audio-input-selector', 'play-displays']);
    const side = q(c, '.play-display-side');
    expect([...side.children].map(k => k.className)).toEqual(['play-display-minimise', 'play-display-toggle']);
    expect(side.previousElementSibling.tagName).toBe('CANVAS');
    expect(row.querySelectorAll('.play-display-minimise').length).toBe(1);
  });

  it('collapses and restores both the audio player and the meter', () => {
    const c = mount({ showingPlay: true });
    expect(q(c, '.mini-player')).not.toBeNull();
    expect(q(c, '#play-meter-canvas')).not.toBeNull();
    expect(minus(c).getAttribute('aria-label')).toBe(MINIMISE_LABEL);
    fireEvent.click(minus(c));
    expect(q(c, '.mini-player')).toBeNull();
    expect(q(c, 'canvas')).toBeNull();
    expect(minus(c).getAttribute('aria-expanded')).toBe('false');
    expect(minus(c).getAttribute('aria-label')).toBe(RESTORE_LABEL);
    expect(q(c, '.play-display-toggle')).not.toBeNull();
    fireEvent.click(minus(c));
    expect(q(c, '.mini-player')).not.toBeNull();
    expect(q(c, '#play-meter-canvas')).not.toBeNull();
    expect(minus(c).getAttribute('aria-expanded')).toBe('true');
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

  it('leaves the Compare tab mini player without a minus', () => {
    const c = mount({ showingCompare: true });
    expect(q(c, '.mini-player')).not.toBeNull();
    expect(q(c, '.play-display-minimise')).toBeNull();
  });
});
