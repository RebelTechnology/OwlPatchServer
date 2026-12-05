import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { RecordClip } from './RecordClip';

afterEach(cleanup);

class FakeRecorder {
  constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['abc']) }); this.onstop(); }
}
FakeRecorder.isTypeSupported = () => true;

const instance = { createRecordingStream: () => ({ stream: {}, release() {} }) };
const show = (props = {}) => render(
  <RecordClip instance={instance} soundOn patchId="p1" Recorder={FakeRecorder} {...props} />);
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};

const start = c => fireEvent.click(c.querySelector('.record-start'));
const saveIt = async c => { await act(async () => { fireEvent.click(c.querySelector('.record-save')); }); };

describe('RecordClip', () => {
  it('is labelled RECORD and is off until the sound is on', () => {
    const { container } = show({ soundOn: false });
    expect(container.querySelector('.record-start').textContent).toBe('RECORD');
    expect(container.querySelector('.record-start').disabled).toBe(true);
    // the Play tab's message box now says Press SOUND to play (issue73)
    expect(container.textContent).not.toContain('Turn SOUND on to record.');
  });

  it('is off while comparing', () => {
    const { container, rerender } = show({ comparing: true });
    expect(container.querySelector('.record-start').disabled).toBe(true);
    expect(container.textContent).toContain('RECORD is off while comparing.');
    rerender(<RecordClip instance={instance} soundOn patchId="p1" Recorder={FakeRecorder} />);
    expect(container.querySelector('.record-start').disabled).toBe(false);
  });

  it('a compare that starts during a recording throws it away', () => {
    const { container, rerender } = show();
    start(container);
    expect(container.querySelector('.record-save')).not.toBeNull();
    rerender(<RecordClip instance={instance} soundOn comparing patchId="p1" Recorder={FakeRecorder} />);
    expect(container.querySelector('.record-clip').className).not.toContain('recording');
    expect(container.querySelector('.record-save')).toBeNull();
  });

  it('offers Save and Discard while recording, and nothing is saved or kept without Save', () => {
    const save = vi.fn();
    const keep = vi.fn();
    const { container } = show({ save, keep, canKeep: true });
    expect(container.querySelector('.record-save')).toBeNull();
    start(container);
    expect(container.querySelector('.record-clip').className).toContain('recording');
    expect(container.textContent).toContain('Recording 0 s of 30 s');
    expect([...container.querySelectorAll('.record-save, .record-discard')].map(b => b.textContent)).toEqual(['Save', 'Discard']);
    fireEvent.click(container.querySelector('.record-discard'));
    expect(container.querySelector('.record-clip').className).not.toContain('recording');
    expect(container.querySelector('audio')).toBeNull();
    expect(container.querySelector('.record-save, .record-keep, .record-result')).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(keep).not.toHaveBeenCalled();
  });

  it('Save ends the recording and writes the clip to a file', async () => {
    const save = vi.fn();
    const { container } = show({ save, fileBase: 'My_Patch' });
    start(container);
    await saveIt(container);
    expect(save).toHaveBeenCalledTimes(1);
    const file = save.mock.calls[0][0];
    expect(file.name).toBe('My_Patch-clip.webm');
    expect(file.url).toBe('blob:x');
    expect(file.blob.size).toBe(3);
    expect(container.querySelector('.record-clip').className).not.toContain('recording');
    expect(container.querySelector('.record-saved').textContent).toContain('My_Patch-clip.webm');
    expect(container.querySelector('audio.record-audio').getAttribute('src')).toBe('blob:x');
  });

  it('offers Keep as preview to an author or admin only, after Save', async () => {
    const other = show({ canKeep: false, save: () => {} });
    start(other.container);
    await saveIt(other.container);
    expect(other.container.querySelector('.record-keep')).toBeNull();
    cleanup();
    const owner = show({ canKeep: true, save: () => {} });
    start(owner.container);
    expect(owner.container.querySelector('.record-keep')).toBeNull();
    await saveIt(owner.container);
    expect(owner.container.querySelector('.record-keep')).not.toBeNull();
  });

  it('uploads the clip on Keep and reports the result', async () => {
    const keep = vi.fn(() => Promise.resolve({ ok: true, previewAudioUrl: '/api/patch/p1/preview-audio?v=1' }));
    const onKept = vi.fn();
    const { container } = show({ canKeep: true, keep, onKept, save: () => {} });
    start(container);
    await saveIt(container);
    await act(async () => { fireEvent.click(container.querySelector('.record-keep')); });
    expect(keep).toHaveBeenCalledWith('p1', expect.any(Blob));
    await waitFor(() => expect(onKept).toHaveBeenCalledWith('/api/patch/p1/preview-audio?v=1'));
    expect(container.textContent).toContain('Saved as the preview of this patch.');
  });

  it('shows the server\'s refusal', async () => {
    const keep = () => Promise.resolve({ ok: false, message: 'You are not authorized to edit this patch.' });
    const { container } = show({ canKeep: true, keep, save: () => {} });
    start(container);
    await saveIt(container);
    await act(async () => { fireEvent.click(container.querySelector('.record-keep')); });
    expect(container.querySelector('.record-message.error').textContent).toContain('not authorized');
  });

  it('Close drops the saved clip from the page', async () => {
    const { container } = show({ save: () => {} });
    start(container);
    await saveIt(container);
    fireEvent.click(container.querySelector('.record-close'));
    expect(container.querySelector('audio')).toBeNull();
    expect(container.querySelector('.record-result')).toBeNull();
  });

  it('throws a recording away when the sound stops', () => {
    const { container, rerender } = show();
    start(container);
    rerender(<RecordClip instance={instance} soundOn={false} patchId="p1" Recorder={FakeRecorder} />);
    expect(container.querySelector('.record-clip').className).not.toContain('recording');
    expect(container.querySelector('audio')).toBeNull();
  });
});
