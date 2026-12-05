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

describe('RecordClip', () => {
  it('is disabled until the sound is on', () => {
    const { container } = show({ soundOn: false });
    expect(container.querySelector('.record-start').disabled).toBe(true);
    expect(container.textContent).toContain('Turn SOUND on to record.');
  });

  it('is labelled RECORD', () => {
    expect(show().container.querySelector('.record-start').textContent).toBe('RECORD');
  });

  it('records, shows the recording state, then plays the clip back', () => {
    const { container } = show();
    fireEvent.click(container.querySelector('.record-start'));
    expect(container.querySelector('.record-clip').className).toContain('recording');
    expect(container.textContent).toContain('Recording 0 s of 30 s');
    fireEvent.click(container.querySelector('.record-stop'));
    expect(container.querySelector('audio.record-audio').getAttribute('src')).toBe('blob:x');
    fireEvent.click(container.querySelector('.record-discard'));
    expect(container.querySelector('audio')).toBeNull();
  });

  it('offers Keep as preview to an author or admin only', () => {
    const other = show({ canKeep: false });
    fireEvent.click(other.container.querySelector('.record-start'));
    fireEvent.click(other.container.querySelector('.record-stop'));
    expect(other.container.querySelector('.record-keep')).toBeNull();
    expect(other.container.querySelector('audio')).not.toBeNull();
    cleanup();
    const owner = show({ canKeep: true });
    fireEvent.click(owner.container.querySelector('.record-start'));
    fireEvent.click(owner.container.querySelector('.record-stop'));
    expect(owner.container.querySelector('.record-keep')).not.toBeNull();
  });

  it('uploads the clip on Keep and reports the result', async () => {
    const keep = vi.fn(() => Promise.resolve({ ok: true, previewAudioUrl: '/api/patch/p1/preview-audio?v=1' }));
    const onKept = vi.fn();
    const { container } = show({ canKeep: true, keep, onKept });
    fireEvent.click(container.querySelector('.record-start'));
    fireEvent.click(container.querySelector('.record-stop'));
    await act(async () => { fireEvent.click(container.querySelector('.record-keep')); });
    expect(keep).toHaveBeenCalledWith('p1', expect.any(Blob));
    await waitFor(() => expect(onKept).toHaveBeenCalledWith('/api/patch/p1/preview-audio?v=1'));
    expect(container.textContent).toContain('Saved as the preview of this patch.');
  });

  it('shows the server\'s refusal', async () => {
    const keep = () => Promise.resolve({ ok: false, message: 'You are not authorized to edit this patch.' });
    const { container } = show({ canKeep: true, keep });
    fireEvent.click(container.querySelector('.record-start'));
    fireEvent.click(container.querySelector('.record-stop'));
    await act(async () => { fireEvent.click(container.querySelector('.record-keep')); });
    expect(container.querySelector('.record-message.error').textContent).toContain('not authorized');
  });

  it('throws a recording away when the sound stops', () => {
    const { container, rerender } = show();
    fireEvent.click(container.querySelector('.record-start'));
    rerender(<RecordClip instance={instance} soundOn={false} patchId="p1" Recorder={FakeRecorder} />);
    expect(container.querySelector('.record-clip').className).not.toContain('recording');
    expect(container.querySelector('audio')).toBeNull();
  });
});
