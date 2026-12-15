// A/B compare on the Play tab: two patches run on the same audio input and MIDI, and a switch selects
// which one is heard. Both keep running; the switch only changes two output gains, with a short crossfade.
//
// This file holds the parts that need no page: the state machine, the gain logic, the audio wiring and the
// loading of the second patch. containers/PatchPreview/Compare.js is the page part.
import apiRequest from 'utils/apiRequest';

export const SIDES = ['A', 'B'];
// A linear crossfade this long keeps the switch from clicking and is still immediate to the ear.
export const FADE_SECONDS = 0.03;

// --- the state machine -------------------------------------------------------------------------------------
//
//   off --pick--> loading --loaded--> active --leave--> off
//    |               |  ^               |
//    |               |  +-sound on--+   +--sound off--> waiting
//    +--wait---------|--> waiting --+
//                    +--failed--> off
//
// `other` is the second patch ({ _id, seoName, name }); `side` is the side that is heard; `message` says why the
// last attempt failed. A result for a patch that is no longer the one being loaded is ignored. `waiting` is a second
// patch chosen while the sound is off: it loads once the sound is on. The side can be chosen whenever there
// is a second patch.
export const initialCompare = () => ({ status: 'off', other: null, side: 'A', message: '' });

export const normaliseSide = side => (String(side || '').toUpperCase() === 'B' ? 'B' : 'A');

const summaryOf = other => ({ _id: other._id, seoName: other.seoName, name: other.name || other.seoName });

export const pickCompare = (state, other, side) => ({
  status: 'loading', other: summaryOf(other), side: normaliseSide(side), message: ''
});

export const waitCompare = (state, other, side) => ({
  status: 'waiting', other: summaryOf(other), side: normaliseSide(side), message: ''
});

// The sound went off: the second patch stays chosen and loads again when the sound is back.
export const pauseCompare = state => (state.other && state.status !== 'off' && state.status !== 'waiting'
  ? { ...state, status: 'waiting' } : state);

const isCurrent = (state, seoName) => state.status === 'loading' && state.other && state.other.seoName === seoName;

export const compareLoaded = (state, seoName, other) => {
  if (!isCurrent(state, seoName)) return state;
  return { ...state, status: 'active', other: { ...state.other, ...(other || {}) }, message: '' };
};

export const compareFailed = (state, seoName, message) => {
  if (!isCurrent(state, seoName)) return state;
  return { status: 'off', other: null, side: 'A', message: message || 'The patch could not be loaded.' };
};

export const selectSide = (state, side) => (state.other && normaliseSide(side) !== state.side
  ? { ...state, side: normaliseSide(side) } : state);

export const toggleSide = state => selectSide(state, state.side === 'A' ? 'B' : 'A');

export const leaveCompare = () => initialCompare();

export const isActive = state => state.status === 'active';

// --- the gains ---------------------------------------------------------------------------------------------

// The gain of each side for the side that is heard.
export const sideGains = side => ({ A: side === 'B' ? 0 : 1, B: side === 'B' ? 1 : 0 });

// Ramps the two gain nodes to those of `side`, starting from where they are now (so a second switch in the middle
// of a fade does not jump). `gains` is { A: GainNode, B: GainNode }.
export const crossfadeTo = (gains, side, now, fade = FADE_SECONDS) => {
  const target = sideGains(side);
  SIDES.forEach(s => {
    const param = gains[s].gain;
    const from = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(from, now);
    param.linearRampToValueAtTime(target[s], now + fade);
  });
  return target;
};

// --- the audio ----------------------------------------------------------------------------------------------

// Puts the output of both patches through a gain each to the speakers, with `side` heard. `a` and `b` are webAudio
// instances on the same AudioContext, `outputs` each patch's number of outputs. The second patch gets the first one's
// audio input and MIDI. Returns { gains, select(side), dispose() }; dispose() undoes everything but closing `b`, and
// leaves `a` unconnected from the speakers for the caller to connect again.
export const connectCompare = (a, b, { outputsA, outputsB, side = 'A' } = {}) => {
  const ctx = a.audioContext;
  const gains = { A: ctx.createGain(), B: ctx.createGain() };
  const start = sideGains(side);
  gains.A.gain.value = start.A;
  gains.B.gain.value = start.B;
  gains.A.connect(ctx.destination);
  gains.B.connect(ctx.destination);
  a.disconnectFromOutput();
  a.connectToOutput({ outputs: outputsA, destination: gains.A });
  b.connectToOutput({ outputs: outputsB, destination: gains.B });
  const unmirror = a.addMirror(b);
  return {
    gains,
    select(next) { return crossfadeTo(gains, next, ctx.currentTime); },
    dispose() {
      unmirror();
      a.disconnectFromOutput();
      b.disconnectFromOutput();
      gains.A.disconnect();
      gains.B.disconnect();
    }
  };
};

// --- loading the second patch -----------------------------------------------------------------------------

const readJson = response => response.json().catch(() => ({}));

// Fetches the patch by seoName and its web build. Resolves to { patch, source }; rejects with an Error whose message
// can be shown to the user. `request` is the API call (utils/apiRequest).
export const loadComparePatch = (seoName, request = apiRequest) => {
  const fail = message => { throw new Error(message); };
  return request('/patch/?seoName=' + encodeURIComponent(seoName))
    .then(res => res.status === 404 ? fail('There is no patch called ' + seoName + '.')
      : !res.ok ? fail('The patch could not be loaded (HTTP ' + res.status + ').') : readJson(res), () => fail('The patch could not be loaded: no connection.'))
    .then(json => {
      const patch = json && json.result;
      if (!patch || !patch._id) fail('The patch could not be loaded.');
      if (!patch.jsAvailable) fail((patch.name || seoName) + ' has no web build, so it cannot run here.');
      return request('/builds/' + patch._id + '?format=js&download=0&cachebust=' + Date.now())
        .then(res => res.ok ? res.text() : fail('The web build of ' + (patch.name || seoName) + ' could not be loaded (HTTP ' + res.status + ').'),
          () => fail('The web build of ' + (patch.name || seoName) + ' could not be loaded: no connection.'))
        .then(source => source ? { patch, source } : fail('The web build of ' + (patch.name || seoName) + ' is empty.'));
    });
};

// The parameters of the patch by seoName (its knobs and buttons), without its web build: the second patch shows its
// controls before the sound is on. Resolves to an array; rejects with an Error whose message can be shown.
export const loadCompareParameters = (seoName, request = apiRequest) => request('/patch/?seoName=' + encodeURIComponent(seoName))
  .then(res => res.ok ? readJson(res) : Promise.reject(new Error('The patch could not be loaded (HTTP ' + res.status + ').')),
    () => Promise.reject(new Error('The patch could not be loaded: no connection.')))
  .then(json => (json && json.result && Array.isArray(json.result.parameters) ? json.result.parameters : []));

// The patches that can be picked, from the patch list: by name (case-insensitive, anywhere in it), never the patch
// being played, at most `limit`.
export const matchPatches = (list, text, exceptSeoName, limit = 8) => {
  const needle = String(text || '').trim().toLowerCase();
  return (list || [])
    .filter(p => p && p.seoName && p.seoName !== exceptSeoName && p.published !== false
      && (!needle || String(p.name || p.seoName).toLowerCase().includes(needle)))
    .slice(0, limit);
};
