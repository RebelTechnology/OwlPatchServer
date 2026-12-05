import { describe, it, expect, vi } from 'vitest';
import { createClipRecorder, canKeepClip, pickMimeType, MAX_CLIP_SECONDS } from './clipRecorder';

// A MediaRecorder that records nothing but follows the same events.
const fakeRecorder = (chunkSize = 100) => {
  const made = [];
  class Fake {
    constructor(stream, options) { this.stream = stream; this.options = options; this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; made.push(this); }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      if (chunkSize) this.ondataavailable({ data: new Blob([new Uint8Array(chunkSize)]) });
      this.onstop();
    }
  }
  Fake.isTypeSupported = t => t === 'audio/webm;codecs=opus';
  Fake.made = made;
  return Fake;
};

const setup = (options = {}) => {
  let time = 0;
  let tick = null;
  const states = [];
  const tap = { stream: {}, release: vi.fn() };
  const Recorder = 'Recorder' in options ? options.Recorder : fakeRecorder();
  const recorder = createClipRecorder({
    openStream: () => tap, onChange: s => states.push(s), Recorder,
    createUrl: () => 'blob:clip', revokeUrl: vi.fn(),
    setTimer: f => { tick = f; return 1; }, clearTimer: () => { tick = null; },
    now: () => time, ...options.extra
  });
  return { recorder, states, tap, Recorder, advance: s => { time += s * 1000; if (tick) tick(); }, hasTimer: () => tick !== null };
};

describe('clip recorder state machine', () => {
  it('goes idle, recording, recorded, and back to idle on discard', () => {
    const { recorder, tap, Recorder } = setup();
    expect(recorder.getState().status).toBe('idle');
    expect(recorder.start()).toBe(true);
    expect(recorder.getState().status).toBe('recording');
    expect(Recorder.made[0].options).toEqual({ mimeType: 'audio/webm;codecs=opus' });
    expect(recorder.stop()).toBe(true);
    const state = recorder.getState();
    expect(state).toMatchObject({ status: 'recorded', url: 'blob:clip', capped: false });
    expect(state.blob.size).toBe(100);
    expect(state.blob.type).toBe('audio/webm');
    expect(tap.release).toHaveBeenCalledTimes(1);
    recorder.discard();
    expect(recorder.getState()).toMatchObject({ status: 'idle', blob: null, url: '' });
  });

  it('counts seconds while recording', () => {
    const { recorder, advance } = setup();
    recorder.start();
    advance(3);
    expect(recorder.getState().seconds).toBe(3);
  });

  it('stops by itself at the length cap and says so', () => {
    const { recorder, advance, hasTimer } = setup();
    recorder.start();
    advance(MAX_CLIP_SECONDS - 1);
    expect(recorder.getState().status).toBe('recording');
    advance(1);
    expect(recorder.getState()).toMatchObject({ status: 'recorded', capped: true, seconds: MAX_CLIP_SECONDS });
    expect(hasTimer()).toBe(false);
  });

  it('honours a shorter cap', () => {
    const { recorder, advance } = setup({ extra: { maxSeconds: 5 } });
    recorder.start();
    advance(5);
    expect(recorder.getState()).toMatchObject({ status: 'recorded', capped: true });
  });

  it('ignores stop when not recording and a second start while recording', () => {
    const { recorder, Recorder } = setup();
    expect(recorder.stop()).toBe(false);
    recorder.start();
    expect(recorder.start()).toBe(false);
    expect(Recorder.made).toHaveLength(1);
  });

  it('records again over a clip, releasing the old one', () => {
    const revokeUrl = vi.fn();
    const { recorder } = setup({ extra: { revokeUrl } });
    recorder.start(); recorder.stop();
    recorder.start();
    expect(revokeUrl).toHaveBeenCalledWith('blob:clip');
    expect(recorder.getState()).toMatchObject({ status: 'recording', blob: null });
  });

  it('abort drops the recording and releases the tap', () => {
    const { recorder, tap } = setup();
    recorder.start();
    recorder.abort();
    expect(recorder.getState().status).toBe('idle');
    expect(tap.release).toHaveBeenCalledTimes(1);
  });

  it('reports an empty recording and a recorder that cannot start', () => {
    const empty = setup({ Recorder: fakeRecorder(0) });
    empty.recorder.start(); empty.recorder.stop();
    expect(empty.recorder.getState()).toMatchObject({ status: 'error', message: 'Nothing was recorded.' });
    const none = setup({ Recorder: null });
    expect(none.recorder.start()).toBe(false);
    expect(none.recorder.getState().status).toBe('error');
    const broken = createClipRecorder({ openStream: () => { throw new Error('x'); }, onChange: () => {}, Recorder: fakeRecorder() });
    expect(broken.start()).toBe(false);
    expect(broken.getState().status).toBe('error');
  });
});

describe('canKeepClip', () => {
  const patch = { author: { wordpressId: 7 } };
  it('is true for the author and for an admin only', () => {
    expect(canKeepClip({ ID: 7 }, patch)).toBe(true);
    expect(canKeepClip({ ID: 1, isAdmin: true }, patch)).toBe(true);
    expect(canKeepClip({ ID: 8 }, patch)).toBe(false);
    expect(canKeepClip({}, patch)).toBe(false);
    expect(canKeepClip(null, patch)).toBe(false);
    expect(canKeepClip({ ID: 7 }, { author: {} })).toBe(false);
  });
});

describe('pickMimeType', () => {
  it('takes the first supported type, or none', () => {
    expect(pickMimeType(fakeRecorder())).toBe('audio/webm;codecs=opus');
    expect(pickMimeType({ isTypeSupported: () => false })).toBe('');
    expect(pickMimeType(null)).toBe('');
  });
});
