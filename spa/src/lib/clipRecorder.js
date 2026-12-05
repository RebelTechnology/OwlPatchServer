// Records the emulator's output as a short clip (DEL15, "Record a clip").
//
// A small state machine around MediaRecorder:
//
//   idle --start--> recording --stop, or the length cap--> recorded --discard--> idle
//                       |                                     |--start--> recording (replaces the clip)
//                       +--error--> error --start--> recording
//
// The state is { status, seconds, blob, url, capped, message }. `capped` is true when the recording ended because it
// reached the length cap. Everything the browser provides is passed in, so the machine is tested without audio.

export const MAX_CLIP_SECONDS = 30;

const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

// The first type this browser's MediaRecorder can write, or '' to let it choose.
export const pickMimeType = (Recorder = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null) => {
  if (!Recorder || !Recorder.isTypeSupported) return '';
  return MIME_TYPES.find(t => Recorder.isTypeSupported(t)) || '';
};

export const recordingIsAvailable = () => typeof MediaRecorder !== 'undefined' && typeof MediaStream !== 'undefined';

// Only the author of a patch or an admin can keep a clip as its preview. `user` is the signed-in user as the SPA
// holds it (`ID`, `isAdmin`); the API checks again.
export const canKeepClip = (user, patch) => {
  if (!user || !user.ID || !patch) return false;
  if (user.isAdmin) return true;
  return !!(patch.author && patch.author.wordpressId && patch.author.wordpressId === user.ID);
};

export const initialState = () => ({ status: 'idle', seconds: 0, blob: null, url: '', capped: false, message: '' });

/**
 * @param {Object} options
 * @param {function(): {stream: MediaStream, release: function}} options.openStream - taps the patch output
 * @param {function(function(Object))} options.onChange - called with each new state
 * @param {number} [options.maxSeconds]
 * @param {Function} [options.Recorder] - MediaRecorder
 * @param {function(Blob): string} [options.createUrl]
 * @param {function(string)} [options.revokeUrl]
 * @param {function} [options.setTimer] / [options.clearTimer] - setInterval and clearInterval
 * @param {function(): number} [options.now] - milliseconds
 */
export const createClipRecorder = ({
  openStream, onChange, maxSeconds = MAX_CLIP_SECONDS,
  Recorder = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null,
  createUrl = blob => URL.createObjectURL(blob),
  revokeUrl = url => URL.revokeObjectURL(url),
  setTimer = (f, ms) => setInterval(f, ms), clearTimer = id => clearInterval(id),
  now = () => Date.now()
}) => {
  let state = initialState();
  let recorder = null;
  let tap = null;
  let timer = null;
  let startedAt = 0;
  let chunks = [];
  let stopping = null; // 'cap' | 'user' | 'abort' while the recorder winds down

  const set = next => { state = Object.assign({}, state, next); onChange(state); };
  const release = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (tap) { tap.release(); tap = null; }
  };
  const dropClip = () => { if (state.url) revokeUrl(state.url); };

  const finish = () => {
    const reason = stopping;
    stopping = null;
    release();
    const type = (recorder && recorder.mimeType) || 'audio/webm';
    recorder = null;
    if (reason === 'abort') return;
    const blob = new Blob(chunks, { type: type.split(';')[0] });
    chunks = [];
    if (!blob.size) {
      set({ status: 'error', message: 'Nothing was recorded.', blob: null, url: '' });
      return;
    }
    set({ status: 'recorded', blob, url: createUrl(blob), capped: reason === 'cap', message: '' });
  };

  const api = {
    getState: () => state,

    start() {
      if (state.status === 'recording') return false;
      if (!Recorder) { set({ status: 'error', message: 'This browser cannot record audio.' }); return false; }
      dropClip();
      try {
        tap = openStream();
        const mimeType = pickMimeType(Recorder);
        recorder = new Recorder(tap.stream, mimeType ? { mimeType } : undefined);
      } catch (e) {
        release();
        recorder = null;
        set({ status: 'error', message: 'Recording could not start.', blob: null, url: '' });
        return false;
      }
      chunks = [];
      stopping = null;
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = finish;
      recorder.onerror = () => { stopping = 'abort'; release(); recorder = null; set({ status: 'error', message: 'Recording failed.' }); };
      startedAt = now();
      recorder.start();
      timer = setTimer(() => {
        const seconds = Math.min(maxSeconds, Math.floor((now() - startedAt) / 1000));
        if (seconds >= maxSeconds) api.stop('cap');
        set({ seconds });
      }, 250);
      set({ status: 'recording', seconds: 0, blob: null, url: '', capped: false, message: '' });
      return true;
    },

    // Ends the recording; the clip appears once the recorder has delivered its data.
    stop(reason = 'user') {
      if (state.status !== 'recording' || !recorder || stopping) return false;
      stopping = reason;
      if (timer !== null) { clearTimer(timer); timer = null; }
      if (recorder.state !== 'inactive') recorder.stop(); else finish();
      return true;
    },

    // Ends the recording and throws it away (the sound was stopped, the page left).
    abort() {
      if (state.status === 'recording' && recorder) {
        stopping = 'abort';
        const r = recorder;
        r.onstop = () => {};
        r.ondataavailable = () => {};
        if (r.state !== 'inactive') r.stop();
        release();
        recorder = null;
        chunks = [];
        set({ status: 'idle', seconds: 0 });
      }
    },

    discard() {
      if (state.status === 'recording') return api.abort();
      dropClip();
      state = initialState();
      onChange(state);
    },

    // The page is going away: no more state changes.
    dispose() {
      api.abort();
      dropClip();
    }
  };
  return api;
};
