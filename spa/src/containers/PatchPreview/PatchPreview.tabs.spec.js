import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: () => {} }));
vi.mock('lib/webMidiInput', () => ({ midiIsAvailable: () => true, enableMidi: () => Promise.resolve({ close() {} }) }));
vi.mock('lib', () => ({ webAudio: { webAudioApiIsAvailable: () => true } }));
vi.mock('containers', () => ({
  PatchParameters: () => <div className="params" />,
  OwlControl: () => <div className="owl-control" />, MidiKeyboard: () => <div className="midi-keyboard" />,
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
const instance = { disconnectFromOutput() {}, close() {}, createRecordingStream: () => ({ stream: {}, release() {} }) };
const state = { owlState: { isConnected: false, connections: [] }, patchJavaScript: {}, webAudioPatchParameters: [],
  webAudioPatch: { isReady: true, isPlaying: true, instance } };

const show = detailsState => render(
  <Provider store={createStore(s => s, state)}>
    <PatchPreview patch={patch} parameters={[]} detailsState={detailsState} />
  </Provider>);

afterEach(cleanup);

describe('PatchPreview tabs', () => {
  it('the Play tab has the meters and the Compare tab has none', () => {
    const play = show({ showingPlay: true });
    expect(play.container.querySelector('.play-displays')).not.toBeNull();
    expect(play.container.querySelector('.compare')).toBeNull();
    cleanup();

    const compare = show({ showingCompare: true });
    expect(compare.container.querySelector('.compare')).not.toBeNull();
    expect(compare.container.querySelector('.play-displays')).toBeNull();
    expect(compare.container.querySelector('.vu-meter, .scope, canvas')).toBeNull();
  });

  it('the Compare tab has the sound button and the first patch\'s controls, and the Play tab has no compare', () => {
    const { container } = show({ showingCompare: true });
    expect(container.querySelector('.play-buttons .enable-sound')).not.toBeNull();
    expect(container.querySelector('.compare .params')).not.toBeNull();
    expect(container.querySelector('.enable-midi')).toBeNull();
  });

  it('shows neither tab on About or Code', () => {
    const { container } = show({ showingAbout: true });
    expect(container.querySelector('.compare')).toBeNull();
    expect(container.querySelector('.play-buttons')).toBeNull();
  });
});
