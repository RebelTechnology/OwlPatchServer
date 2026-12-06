// owl-gen-patches web page: the rack page's state as plain data, its checks and its link (the URL hash's
// `rack` form; graphical patching, docs/patching-multi.md section 3; docs/decisions.md D159-D163). No DOM:
// node tests it (scripts/test-rack-state.mjs), and the JSON export and import (toFile, fromFile; D166) use the same state.
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
// The state, in the JSON file's shape (docs/patching-multi.md, JSON export and import):
//
//   {devices: [{device: "Lich", patch: "offset-spline-random", route: "gen", vals: {A: 0.42, cvAi: 0.5}}, ...],
//    players: [{source: "bass", db: 0}], speaker: true, lfos: [{hz: 0.5}], keyboards: [{octave: 0, velocity: 100}],
//    sequencers: [{loop: "arp", seed: 1, bpm: 120, length: 16, notes: [12, 15, ...], gates: "xxxxxxxxxxxxxxxx"}],
//    cables: [{from: {dev: 0, jack: "cv1o"}, to: {dev: 1, jack: "cvAi"}, color: 0},
//             {from: {dev: "player", jack: "outL"}, to: {dev: 0, jack: "in", ch: 0}, color: 1}, ...]}
//
// - devices: left to right, numbered from 0; `route` only when it is not the model's chosen one; `vals` the
//   controls that differ from their defaults, keyed as phase 1's link (a parameter by its OwlProgram id, an
//   attenuator by its jack's id); `patch: null` an empty device (D212: no patch, its ins passed to its
//   outs; only its attenuators in `vals`), written `rack=Genius` (the device alone) in the link;
// - players: the row's players, left to right at its start (D181: up to MAX_MODULES), each with its source and
//   level in dB; lfos: its LFOs after them, each {hz} (an older state's `shape` only decides where its cables go); speaker: whether the row has the
//   speaker (one, at its end); keyboards: its MIDI keyboards after the LFOs, each {octave, velocity};
//   sequencers: its sequencers after the keyboards, each its loop (SEQ_LOOPS), seed (the random walk's),
//   BPM, `length` (always 16: an older state's 8 reads as 16) and its 16 steps: `notes` (semitones above 0 V, 0..48) and `gates` ("x" on, "." off; the
//   clean state has a list of booleans). The file's older keys read too: `player` (a boolean), `playerDb`, `lfo`;
// - cables: output to input; an end's `dev` is a device's number or "player" / "lfo" / "keyboard" / "sequencer" / "speaker", `n` the module's
//   index among its kind when it is not the first; `ch` (0 left, 1 right)
//   only on a stereo jack's end (the Witch's In and Out, D133, D145); `color` an index into the palette.
//
// The link:
//
//   #v=2&rack=Lich:offset-spline-random:gen,Genius:zdf-diode-ladder&cables=p.outL-0.inL.0,0.cv1o-1.cvAi.4,...
//       &vals=0.A:0.42,1.A:0.3[&modules=speaker][&players=bass:0,drums:-6][&lfo=0.5,2][&keys=0:100,-1:64]
//       [&seq=arp:120:16:1,walk:90:8:4711:<32 hex digits>]
//
// - rack: each device `device:patch[:route]`, or `device` alone for an empty device; cables: `n.jack[/L|R]` ends (n a device's number, `p` the player, `s`
//   the speaker; /L or /R a stereo end's channel) and the colour; vals: `n.key:value`; modules: written only when
//   one is missing (`player`, `speaker` or `none`); players: each player's `source:db`, when the row has more than
//   one or one off its default (bass, 0 dB); lfo: each LFO's speed in Hz (an older link's `shape:hz` reads too); keys: each keyboard's `octave:velocity`
//; seq: each sequencer's `loop:bpm:length:seed`, and its steps only when they are not its loop's: two
//   hex digits a step, its note x 2 + its gate. A cable end of the second player is `p1`, of the third LFO `l2`,
//   of a keyboard `k` (`k.midi`, its MIDI out, D205; `k.sine`, its Sine out, D216; `k.cv` and `k.gate`, its pitch and gate), of a sequencer `q` (`q.pitch`). An LFO's outs are `l.sine`, `l.saw`, `l.triangle`, `l.square` and `l.random`; an older link's `l.out`, `l.bipolar` and `l.gate` read as the out of its shape (the gate: the square). An older link's `pdb` (the one
//   player's level) reads too, and its `k.A` and `k.B` (the keyboard's two MIDI outs) read as `k.midi`.
// - A rack of one device, both modules and the default audio chain (player -> device -> speaker, D141) is written
//   in phase 1's form (web/hash.js: device, patch, route, cables and vals unprefixed), the chain left implied; and a
//   hash without `rack` (phase 1's, or a v1 link) is read as that rack. So every one-device link reads on both pages.

import { NAME, ID, VERSION, readFields, readVersion, listed, readColor, readVals, formatValue, parseHash, formatHash } from "./hash.js";
import { jackRoles } from "./patching.js";
import { offersOn } from "./rack-mapping.js";

/** The row's most devices (question 5, D142). */
export const MAX_DEVICES = 4;
/** The modules' jacks (D135; web/rack-component.js draws them), and their letters in the link. */
export const MODULE_JACKS = {
  player: { outL: { dir: "out", ch: 0, name: "Out L" }, outR: { dir: "out", ch: 1, name: "Out R" } },
  speaker: { inL: { dir: "in", ch: 0, name: "In L" }, inR: { dir: "in", ch: 1, name: "In R" } },
  // the LFO: an out for each shape, each a CV of 0 to 10 V
  lfo: { sine: { dir: "out", name: "Sine", signal: "cv" }, saw: { dir: "out", name: "Saw", signal: "cv" },
    triangle: { dir: "out", name: "Triangle", signal: "cv" }, square: { dir: "out", name: "Square", signal: "cv" },
    random: { dir: "out", name: "Random", signal: "cv" } },
  // the MIDI keyboard: one MIDI out (a USB-C socket), carrying every note it plays; its tones:
  // three mono audio outs
  keyboard: { midi: { dir: "out", name: "MIDI", signal: "midi" }, cv: { dir: "out", name: "CV", signal: "cv" }, gate: { dir: "out", name: "Gate", signal: "gate" },
    saw: { dir: "out", name: "Saw" }, sine: { dir: "out", name: "Sine" }, square: { dir: "out", name: "Square" } },
  // the sequencer: a clock in, a pitch out (1 V/octave), a gate out and a MIDI out
  sequencer: { clock: { dir: "in", name: "Clock", signal: "gate" }, pitch: { dir: "out", name: "Pitch", signal: "cv" },
    gate: { dir: "out", name: "Gate", signal: "gate" }, midi: { dir: "out", name: "MIDI", signal: "midi" } },
};
/** The sequencer: its 16 steps, notes (semitones above 0 V: 0..4 V at
 * 1 V/octave), BPM (a step a sixteenth note), the random walk's seed and the built-in loops, in its menu's order. */
export const SEQ_STEPS = 16;
export const SEQ_NOTE = { min: 0, max: 48 };
export const SEQ_BPM = { min: 20, max: 300, init: 120 };
export const SEQ_SEED = { min: 1, max: 99999, init: 1 };
export const SEQ_LOOPS = ["arp", "scale", "bass", "octaves", "acid", "gates", "pulse", "walk"];

/** A seeded random source (mulberry32): the same `seed` gives the same numbers, 0..1, on every page. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PENTA = [0, 3, 5, 7, 10];
const gatesOf = (text) => [...text].map((c) => c === "x");
/**
 * A built-in pattern's 16 steps: {notes, gates}, all in C minor, note 0 being C2. `arp` an arpeggio of the C minor chord
 * over two octaves, every step gated; `scale` the C natural minor scale up an octave and back, a rest to end; `bass` a
 * syncopated funk bass line on C; `octaves` a driving pulse between C and the C above; `acid` a squelchy line of repeated
 * low notes, octave jumps and a rest or two; `gates` a gate pattern on one note (3-3-4-3-3, a sixteen-step clave); `pulse` a
 * four-on-the-floor gate on one note; `walk` a random walk on the C minor pentatonic scale, a step of up to two notes each,
 * about one step in five a rest, from `seed`.
 */
export function seqLoop(loop, seed = SEQ_SEED.init) {
  if (loop === "scale") return { notes: [12, 14, 15, 17, 19, 20, 22, 24, 22, 20, 19, 17, 15, 14, 12, 12], gates: gatesOf("xxxxxxxxxxxxxxx.") };
  if (loop === "bass") return { notes: [0, 0, 12, 0, 0, 10, 12, 0, 0, 0, 12, 0, 7, 5, 3, 5], gates: gatesOf("x.x..xx.x.x.x.xx") };
  if (loop === "octaves") return { notes: [0, 12, 0, 12, 0, 12, 0, 12, 3, 15, 3, 15, 5, 17, 5, 17], gates: new Array(SEQ_STEPS).fill(true) };
  if (loop === "acid") return { notes: [0, 0, 12, 0, 0, 15, 12, 10, 0, 0, 12, 0, 7, 7, 5, 3], gates: gatesOf("xx.xx.xxxx.xxx.x") };
  if (loop === "gates") return { notes: new Array(SEQ_STEPS).fill(24), gates: gatesOf("x..x..x...x..x..") };
  if (loop === "pulse") return { notes: new Array(SEQ_STEPS).fill(12), gates: gatesOf("x...x...x...x...") };
  if (loop === "walk") {
    const r = seeded(seed), notes = [], gates = [];
    let i = 10;
    for (let k = 0; k < SEQ_STEPS; k++) {
      if (k) i = Math.max(0, Math.min(20, i + Math.floor(r() * 5) - 2));
      notes.push(12 * Math.floor(i / 5) + PENTA[i % 5]);
      gates.push(k === 0 || r() >= 0.2);
    }
    return { notes, gates };
  }
  return { notes: [12, 15, 19, 24, 27, 24, 19, 15, 12, 15, 19, 24, 27, 31, 27, 24], gates: new Array(SEQ_STEPS).fill(true) };
}

/** A sequencer's steps in the link: two hex digits a step, its note x 2 + its gate. */
const stepsText = (q) => q.notes.map((n, i) => (n * 2 + (q.gates[i] ? 1 : 0)).toString(16).padStart(2, "0")).join("");
/** Whether sequencer `q`'s steps are its loop's. */
const isLoop = (q) => { const l = seqLoop(q.loop, q.seed); return l.notes.every((n, i) => n === q.notes[i] && l.gates[i] === q.gates[i]); };
/** The keyboard's octave shift (its two octaves start at C4, MIDI note 60, plus 12 per octave) and its velocity
 *. */
export const KEY_OCTAVE = { min: -3, max: 3, init: 0 };
export const KEY_VELOCITY = { min: 1, max: 127, init: 100 };
/** The LFO module's shapes (an out each), its speed range (Hz) and default; the player's level range (dB). */
export const LFO_SHAPES = ["sine", "saw", "triangle", "square", "random"];
export const LFO_HZ = { min: 0.01, max: 20, init: 0.5 };
export const PLAYER_DB = { min: -40, max: 6 };
/** The player's sources (the page's menu; "mic" and "file" are the page's input, D181) and the most of each module. */
export const PLAYER_SOURCES = ["bass", "drums", "ramp", "clock", "sine", "noise", "mic", "file"];
export const MAX_MODULES = 4;
const LETTER = { player: "p", speaker: "s", lfo: "l", keyboard: "k", sequencer: "q" }, KIND = { p: "player", s: "speaker", l: "lfo", k: "keyboard", q: "sequencer" };
const PATCHABLE = ["cv", "gate", "audio", "midi"];
const END = new RegExp(`^(\\d+|[plkq]\\d*|s)\\.(${ID})(?:/([LR]))?$`);
const RACK_CABLE = new RegExp(`^(\\d+\\.${ID}(?:/[LR])?|(?:[plkq]\\d*|s)\\.${ID}(?:/[LR])?)-(\\d+\\.${ID}(?:/[LR])?|(?:[plkq]\\d*|s)\\.${ID}(?:/[LR])?)(?:\\.([0-9]+))?$`);
const RACK_KEYS = ["v", "rack", "modules", "cables", "vals", "players", "lfo", "keys", "seq", "pdb"];

const isDev = (d) => Number.isInteger(d) && d >= 0;
const isModule = (d) => d === "player" || d === "speaker" || d === "lfo" || d === "keyboard" || d === "sequencer";
/** A module end's index among its kind (0 the first; `n` given only from 1). */
const nOf = (e) => (Number.isInteger(e.n) && e.n > 0 ? e.n : 0);
/** Whether a clean state has module `dev` number `n`. */
const hasModule = (state, dev, n = 0) => (dev === "player" ? state.players.length > n : dev === "lfo" ? state.lfos.length > n
  : dev === "keyboard" ? state.keyboards.length > n : dev === "sequencer" ? state.sequencers.length > n : n === 0 && !!state.speaker);
const isDefaultPlayer = (p) => p.source === "bass" && p.db === 0;
/** An LFO's speed as written: three significant figures. */
const hzText = (hz) => String(Number(hz.toPrecision(3)));
const stereoCh = (r) => r && r.signal === "audio" && r.ch === "LR";

// ---------------------------------------------------------------- the jacks

/** The jacks of a device for a model (patching.js jackRoles, from `devices`), or a module's. */
function rolesOf(kind, model, devices) {
  if (isModule(kind)) {
    const out = {};
    for (const [id, j] of Object.entries(MODULE_JACKS[kind])) out[id] = { id, signal: j.signal || "audio", dir: j.dir, ch: j.ch, name: j.name };
    return out;
  }
  return jackRoles(kind, model || { outputs: [] }, devices);
}

/** A slot's audio ends on side `dir`, one per channel (0, 1): a mono jack, or a stereo jack with `ch` (as
 * web/rack-component.js audioEnds, D141). */
function audioEnds(roles, dev, dir) {
  const rs = Object.values(roles).filter((r) => r.signal === "audio" && r.dir === dir), out = [];
  for (const ch of [0, 1]) {
    const mono = rs.find((r) => r.ch === ch), st = rs.find((r) => r.ch === "LR");
    if (mono) out.push({ dev, jack: mono.id });
    else if (st) out.push({ dev, jack: st.id, ch });
  }
  return out;
}

/**
 * The default audio chain of a rack of one device: the player's outs into the device's ins and its outs into
 * the speaker, a cable per channel, coloured from 0 in that order, as a new rack page patches it.
 */
export function defaultChain(device, devices) {
  const dev = rolesOf(device, null, devices), cables = [];
  const pairs = [[audioEnds(rolesOf("player"), "player", "out"), audioEnds(dev, 0, "in")],
    [audioEnds(dev, 0, "out"), audioEnds(rolesOf("speaker"), "speaker", "in")]];
  for (const [outs, ins] of pairs) outs.forEach((o, i) => { if (ins[i]) cables.push({ from: o, to: ins[i], color: cables.length }); });
  return cables;
}

/** A cable end on a keyboard's MIDI A or B, as the keyboard had two MIDI outs, moved to its one (`midi`). */
const oldMidi = (e) => (e && typeof e === "object" && e.dev === "keyboard" && (e.jack === "A" || e.jack === "B") ? { ...e, jack: "midi" } : e);
/** A cable end on an older LFO's unipolar, bipolar or gate out, moved to the out of the LFO's shape (`shapes`, the
 * LFOs' in the row's order) or, for the gate, the square's. */
const oldLfo = (e, shapes) => {
  if (!e || typeof e !== "object" || e.dev !== "lfo") return e;
  const shape = shapes[nOf(e)] || "sine";
  return e.jack === "out" || e.jack === "bipolar" ? { ...e, jack: shape } : e.jack === "gate" ? { ...e, jack: "square" } : e;
};
const sameEnd = (a, b) => a.dev === b.dev && nOf(a) === nOf(b) && a.jack === b.jack && (a.ch ?? null) === (b.ch ?? null);
const sameCable = (a, b) => sameEnd(a.from, b.from) && sameEnd(a.to, b.to) && a.color === b.color;

// ---------------------------------------------------------------- the checks

/**
 * The state cleaned for `devices` (web/devices.js DEVICES) and `models` (data/models.json's list): {state, notes}.
 * Never an error: an unknown device, model or route drops that device, and its cables with it (the others
 * renumbered); a device past `max` is dropped; an unknown jack or control, an incompatible cable (unlike signals,
 * two outputs or inputs, a stereo channel taken, a jack patched twice), a value outside 0..1 drop that item. Each
 * drop leaves a note (a short sentence). A cable given input first is turned round; a stereo end without its
 * channel takes the first one free; a colour missing or outside the palette (`colors`) is the one after the
 * cable before it. `fallback`: {device, patch} for an entry that names none (a phase-1 link without them); a
 * state from a phase-1 link (`chain`) gets the default audio chain first.
 */
export function validate(state, devices, models, { max = MAX_DEVICES, colors = 7, fallback = {}, offered = null } = {}) {
  const notes = [], note = (s) => notes.push(s);
  const src = state && typeof state === "object" ? state : {};
  const list = Array.isArray(src.devices) ? src.devices : [];
  const out = { devices: [], players: [], speaker: src.speaker !== false, lfos: [], keyboards: [], sequencers: [], cables: [] };
  // the players, or an older state's one `player` and its `playerDb`
  const players = Array.isArray(src.players) ? src.players : src.player === false ? [] : [{ db: src.playerDb }];
  for (const [i, p0] of players.entries()) {
    if (out.players.length >= MAX_MODULES) { note(`the row holds at most ${MAX_MODULES} players: player ${i + 1} is left out with its cables`); break; }
    const p = p0 && typeof p0 === "object" ? p0 : {};
    const source = p.source === undefined ? "bass" : PLAYER_SOURCES.includes(p.source) ? p.source : null;
    if (source === null) note(`player ${i + 1} has no source ${JSON.stringify(p.source)}: it plays the bass loop`);
    let db = 0;
    if (p.db !== undefined && p.db !== 0) {
      if (typeof p.db === "number" && Number.isFinite(p.db) && p.db >= PLAYER_DB.min && p.db <= PLAYER_DB.max) db = Math.round(p.db * 2) / 2;
      else note(`player ${i + 1}'s level ${JSON.stringify(p.db)} is not ${PLAYER_DB.min} to ${PLAYER_DB.max} dB: it is 0 dB`);
    }
    out.players.push({ source: source || "bass", db });
  }
  // the LFOs, or an older state's one `lfo`: a bad speed replaced by the default with a note. An older state's LFO had
  // one shape at a time, on its unipolar and bipolar outs, and a gate: its cables go to the out of that shape, and
  // the gate's to the square's (`oldLfo`)
  const oldShapes = [];
  const lfos = Array.isArray(src.lfos) ? src.lfos : src.lfo !== undefined && src.lfo !== null && src.lfo !== false ? [src.lfo] : [];
  for (const [i, l0] of lfos.entries()) {
    if (out.lfos.length >= MAX_MODULES) { note(`the row holds at most ${MAX_MODULES} LFOs: LFO ${i + 1} is left out with its cables`); break; }
    const l = l0 && typeof l0 === "object" ? l0 : {};
    oldShapes.push(LFO_SHAPES.includes(l.shape) ? l.shape : "sine");
    const ok = typeof l.hz === "number" && Number.isFinite(l.hz) && l.hz >= LFO_HZ.min && l.hz <= LFO_HZ.max;
    if (l.hz !== undefined && !ok) note(`LFO ${i + 1}'s speed ${JSON.stringify(l.hz)} is not ${LFO_HZ.min} to ${LFO_HZ.max} Hz: it is ${LFO_HZ.init} Hz`);
    out.lfos.push({ hz: ok ? +hzText(l.hz) : LFO_HZ.init });
  }
  // the keyboards: an octave or velocity out of its range replaced by the default with a note
  for (const [i, k0] of (Array.isArray(src.keyboards) ? src.keyboards : []).entries()) {
    if (out.keyboards.length >= MAX_MODULES) { note(`the row holds at most ${MAX_MODULES} keyboards: keyboard ${i + 1} is left out with its cables`); break; }
    const k = k0 && typeof k0 === "object" ? k0 : {};
    const int = (x, r) => Number.isInteger(x) && x >= r.min && x <= r.max;
    if (k.octave !== undefined && !int(k.octave, KEY_OCTAVE)) note(`keyboard ${i + 1}'s octave ${JSON.stringify(k.octave)} is not ${KEY_OCTAVE.min} to ${KEY_OCTAVE.max}: it is ${KEY_OCTAVE.init}`);
    if (k.velocity !== undefined && !int(k.velocity, KEY_VELOCITY)) note(`keyboard ${i + 1}'s velocity ${JSON.stringify(k.velocity)} is not ${KEY_VELOCITY.min} to ${KEY_VELOCITY.max}: it is ${KEY_VELOCITY.init}`);
    out.keyboards.push({ octave: int(k.octave, KEY_OCTAVE) ? k.octave : KEY_OCTAVE.init, velocity: int(k.velocity, KEY_VELOCITY) ? k.velocity : KEY_VELOCITY.init });
  }
  // the sequencers: a bad loop, seed, BPM or length replaced by the default with a note; steps missing or bad
  // are the loop's
  for (const [i, q0] of (Array.isArray(src.sequencers) ? src.sequencers : []).entries()) {
    if (out.sequencers.length >= MAX_MODULES) { note(`the row holds at most ${MAX_MODULES} sequencers: sequencer ${i + 1} is left out with its cables`); break; }
    out.sequencers.push(cleanSequencer(q0, `sequencer ${i + 1}`, note));
  }
  const map = new Map(), models_ = new Map();
  const known = (d) => typeof d === "string" && Object.prototype.hasOwnProperty.call(devices, d) && (!offered || offered.includes(d));
  list.forEach((e0, i) => {
    const e = e0 && typeof e0 === "object" ? e0 : {};
    // `patch: null` is an empty device; a device that names none (undefined) takes the fallback's
    const device = e.device ?? fallback.device ?? null, patch = e.patch ?? fallback.patch ?? null, empty = e.patch === null;
    const what = `device ${i}${typeof device === "string" ? ` (${device})` : ""}`;
    if (e.invalid !== undefined) { note(`${what}: "${e.invalid}" is not device:patch:route: left out with its cables`); return; }
    if (!known(device)) { note(`no device "${device}": ${what} is left out with its cables`); return; }
    if (empty) {
      // an empty device: no patch, so no route and no parameter; its attenuators' values are kept
      if (out.devices.length >= max) { note(`the row holds at most ${max} devices: ${what} is left out with its cables`); return; }
      if (e.route !== undefined && e.route !== null) note(`${what} has no patch: its route "${e.route}" is left out`);
      const pots = new Set((devices[device].controls || []).filter((c) => c.kind === "pot" && c.jack).map((c) => c.jack));
      const vals = {};
      const given = e.vals && typeof e.vals === "object" ? (Array.isArray(e.vals) ? e.vals : Object.entries(e.vals)) : [];
      for (const [k, v] of given) {
        if (!pots.has(k)) { note(`the ${device} with no patch has no control "${k}": its value is left out`); continue; }
        if (!(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) { note(`${k} on ${what}: ${v} is not between 0 and 1: left out`); continue; }
        if (!(k in vals)) vals[k] = v;
      }
      map.set(i, out.devices.length);
      models_.set(out.devices.length, null);
      out.devices.push({ device, patch: null, vals });
      return;
    }
    const m = models.find((x) => x.model === patch);
    if (!m) { note(`no patch "${patch}": ${what} is left out with its cables`); return; }
    // a screen patch draws its own OLED: on the Genius and the Magus only
    if (!offersOn(m, device)) { note(`${patch} draws its own screen, which the ${device} has not (the Genius and the Magus have): ${what} is left out with its cables`); return; }
    let route = e.route ?? null;
    if (route !== null && !((route === "faust" || route === "gen") && m.files && m.files[route])) {
      note(`no route "${route}" for ${patch}: ${what} is left out with its cables`); return;
    }
    if (out.devices.length >= max) { note(`the row holds at most ${max} devices: ${what} is left out with its cables`); return; }
    if (route === m.route) route = null;
    // the controls: a parameter by its OwlProgram id, an attenuator by its jack's id
    const params = new Set((m.parameters || []).map((p) => p.id));
    const pots = new Set((devices[device].controls || []).filter((c) => c.kind === "pot" && c.jack).map((c) => c.jack));
    const vals = {};
    const given = e.vals && typeof e.vals === "object" ? (Array.isArray(e.vals) ? e.vals : Object.entries(e.vals)) : [];
    for (const [k, v] of given) {
      if (!params.has(k) && !pots.has(k)) { note(`${patch} on the ${device} has no control "${k}": its value is left out`); continue; }
      if (!(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) { note(`${k} on ${what}: ${v} is not between 0 and 1: left out`); continue; }
      if (k in vals) continue;
      vals[k] = v;
    }
    map.set(i, out.devices.length);
    models_.set(out.devices.length, m);
    out.devices.push(route ? { device, patch, route, vals } : { device, patch, vals });
  });
  const roles = (dev) => (out.devices[dev] ? rolesOf(out.devices[dev].device, models_.get(dev), devices) : null);
  const cables = [...(src.chain && out.devices.length === 1 && out.players.length && out.speaker ? defaultChain(out.devices[0].device, devices) : []),
    ...(Array.isArray(src.cables) ? src.cables : [])];
  const endText = (e) => (e && typeof e === "object" ? `${isModule(e.dev) ? `${e.dev}${nOf(e) ? ` ${nOf(e) + 1}` : ""}` : `device ${e.dev}`} ${e.jack}` : "?");
  const kept = [];
  for (const k0 of cables) {
    // a cable of an older rack on the keyboard's MIDI A or B (it had two MIDI outs) is on its one MIDI out now
    const k = k0 && typeof k0 === "object" ? { ...k0, ...Object.fromEntries(["from", "to"].map((side) => [side, oldLfo(oldMidi(k0[side]), oldShapes)])) } : k0;
    const text = k && k.from && k.to ? `${endText(k.from)} to ${endText(k.to)}` : JSON.stringify(k);
    if (!k || !k.from || !k.to) { note(`cable ${text} is not from-to: left out`); continue; }
    // the ends: renumbered past a dropped device; a dropped device's cables go with it (its note says so)
    const ends = [];
    let gone = null;
    for (const e of [k.from, k.to]) {
      let dev = e.dev;
      const n = isModule(dev) ? nOf(e) : 0;
      if (isDev(dev)) { if (!map.has(dev)) { gone = ""; break; } dev = map.get(dev); }
      else if (isModule(dev)) { if (!hasModule(out, dev, n)) { gone = `the row has no ${dev}${n ? ` ${n + 1}` : ""}`; break; } }
      else { gone = `no device ${JSON.stringify(dev)}`; break; }
      const r = (isModule(dev) ? rolesOf(dev) : roles(dev))[e.jack];
      if (!r) { gone = `no jack "${e.jack}" on ${isModule(dev) ? `the ${dev}` : `the ${out.devices[dev].device}`}`; break; }
      if (!PATCHABLE.includes(r.signal) || !(r.dir === "in" || r.dir === "out")) { gone = `${r.name} is not patchable`; break; }
      ends.push({ end: { dev, ...(n ? { n } : {}), jack: e.jack, ...(stereoCh(r) && (e.ch === 0 || e.ch === 1) ? { ch: e.ch } : {}) }, r });
    }
    if (gone !== null) { if (gone) note(`cable ${text}: ${gone}: left out`); continue; }
    let [a, b] = ends;
    if (a.r.signal !== b.r.signal && (a.r.signal === "midi" || b.r.signal === "midi")) { note(`cable ${text}: ${a.r.signal} to ${b.r.signal}: MIDI patches only to MIDI: left out`); continue; }
    if (a.r.dir === b.r.dir) { note(`cable ${text}: both are ${a.r.dir === "in" ? "inputs" : "outputs"}: left out`); continue; }
    if (a.r.dir === "in") [a, b] = [b, a];
    const c = { from: a.end, to: b.end, color: Number.isInteger(k.color) && k.color >= 0 && k.color < colors ? k.color : null };
    if (k.color !== null && k.color !== undefined && c.color === null) note(`cable ${text}: colour ${k.color} is not one of the ${colors}: the next one is used`);
    // a stereo end: a cable per channel, the one it names or the first one free
    let why = null;
    for (const [side, x] of [["from", a], ["to", b]]) {
      if (!stereoCh(x.r)) continue;
      const taken = kept.filter((q) => q[side].dev === c[side].dev && nOf(q[side]) === nOf(c[side]) && q[side].jack === c[side].jack).map((q) => q[side].ch);
      if (c[side].ch === undefined) {
        const free = [0, 1].find((n) => !taken.includes(n));
        if (free === undefined) { why = `${x.r.name} has a cable on each channel`; break; }
        c[side].ch = free;
      } else if (taken.includes(c[side].ch)) { why = `${x.r.name} has a cable on its ${c[side].ch ? "right" : "left"} channel`; break; }
    }
    if (!why && kept.some((q) => sameEnd(q.from, c.from) && sameEnd(q.to, c.to))) why = "they are already patched";
    if (why) { note(`cable ${text}: ${why}: left out`); continue; }
    kept.push(c);
  }
  // a cable without a colour gets the one after the cable before it (as phase 1's links, D123)
  let next = 0;
  for (const c of kept) { if (c.color === null) c.color = next % colors; next = c.color + 1; }
  out.cables = kept;
  return { state: out, notes };
}

/** A sequencer's state cleaned (validate's): {loop, seed, bpm, length, notes (16), gates (16 booleans)}. */
function cleanSequencer(q0, what, note) {
  const q = q0 && typeof q0 === "object" ? q0 : {};
  const loop = SEQ_LOOPS.includes(q.loop) ? q.loop : "arp";
  if (q.loop !== undefined && loop !== q.loop) note(`${what} has no loop ${JSON.stringify(q.loop)}: it plays the arpeggio`);
  const int = (x, r) => Number.isInteger(x) && x >= r.min && x <= r.max;
  if (q.seed !== undefined && !int(q.seed, SEQ_SEED)) note(`${what}'s seed ${JSON.stringify(q.seed)} is not ${SEQ_SEED.min} to ${SEQ_SEED.max}: it is ${SEQ_SEED.init}`);
  const seed = int(q.seed, SEQ_SEED) ? q.seed : SEQ_SEED.init;
  const bpmOk = typeof q.bpm === "number" && Number.isFinite(q.bpm) && q.bpm >= SEQ_BPM.min && q.bpm <= SEQ_BPM.max;
  if (q.bpm !== undefined && !bpmOk) note(`${what}'s BPM ${JSON.stringify(q.bpm)} is not ${SEQ_BPM.min} to ${SEQ_BPM.max}: it is ${SEQ_BPM.init}`);
  if (q.length !== undefined && q.length !== 16) note(`${what} always plays its 16 steps: its length ${JSON.stringify(q.length)} is not used`);
  const l = seqLoop(loop, seed);
  let notes = l.notes, gates = l.gates;
  if (q.notes !== undefined || q.gates !== undefined) {
    const g = typeof q.gates === "string" ? [...q.gates] : q.gates;
    const okNotes = Array.isArray(q.notes) && q.notes.length === SEQ_STEPS && q.notes.every((n) => int(n, SEQ_NOTE));
    const okGates = Array.isArray(g) && g.length === SEQ_STEPS && g.every((x) => x === true || x === false || x === 0 || x === 1 || x === "x" || x === ".");
    if (okNotes && okGates) { notes = [...q.notes]; gates = g.map((x) => x === true || x === 1 || x === "x"); }
    else note(`${what}'s steps are not ${SEQ_STEPS} notes ${SEQ_NOTE.min} to ${SEQ_NOTE.max} and ${SEQ_STEPS} gates: it plays its loop's`);
  }
  return { loop, seed, bpm: bpmOk ? Math.round(q.bpm) : SEQ_BPM.init, length: 16, notes, gates };
}

// ---------------------------------------------------------------- the link

/**
 * The hash's state, before the checks (validate): {state, notes, form}. `form` is "rack" (the `rack` form),
 * "phase1" (v=2 without `rack`) or "v1" (no v); the last two are a rack of one device with the default audio chain
 * (`chain: true`) and the link's unprefixed cables and values as that device's. What cannot be read is left out
 * with a note, never an exception.
 */
export function parseRack(text, { colors = 7 } = {}) {
  const notes = [], read = [];
  const fields = readFields(text, read);
  if (!fields.has("rack") || readVersion(fields, []) !== VERSION) {
    const h = parseHash(text, { colors, rack: true });
    notes.push(...h.notes);
    if (fields.has("rack")) notes.push(`rack needs v=${VERSION}: only one device is read`);
    // a phase-1 link without a patch takes the fallback's (only the rack form names an empty device, D212)
    const state = { devices: [{ device: h.device, patch: h.patch ?? undefined, ...(h.route ? { route: h.route } : {}), vals: Object.fromEntries(h.vals) }],
      players: [{}], speaker: true, chain: true,
      cables: h.cables.map((k) => ({ from: { dev: 0, jack: k.from }, to: { dev: 0, jack: k.to }, color: k.color })) };
    return { state, notes, form: h.version === 1 ? "v1" : "phase1" };
  }
  notes.push(...read);
  for (const k of fields.keys()) {
    if (RACK_KEYS.includes(k)) continue;
    if (k === "device" || k === "patch" || k === "route") continue;
    notes.push(`"${k}" is not part of a link`);
  }
  const lost = ["device", "patch", "route"].filter((k) => fields.has(k));
  if (lost.length) notes.push(`${lost.join(", ")} ${lost.length > 1 ? "are" : "is"} left out: the link's rack is read`);
  const state = { devices: [], players: [{}], speaker: true, lfos: [], keyboards: [], sequencers: [], cables: [] };
  for (const item of listed(fields, "rack")) {
    const parts = item.split(":");
    if (parts.length < 1 || parts.length > 3 || !parts.every((p) => NAME.test(p))) { state.devices.push({ invalid: item }); continue; }
    const [device, patch = null, route = null] = parts;
    state.devices.push(route ? { device, patch, route, vals: {} } : { device, patch, vals: {} });
  }
  if (fields.has("modules")) {
    const ms = fields.get("modules") === "none" ? [] : listed(fields, "modules");
    for (const m of ms) if (m !== "player" && m !== "speaker") notes.push(`modules: "${m}" is not the player or the speaker`);
    if (!ms.includes("player")) state.players = [];
    state.speaker = ms.includes("speaker");
  }
  if (fields.has("players")) {
    state.players = listed(fields, "players").map((x) => {
      const [source, db] = x.split(":");
      return { source: source || undefined, db: db === undefined || db === "" ? undefined : Number(db) };
    });
  }
  if (fields.has("lfo")) {
    state.lfos = listed(fields, "lfo").map((x) => {
      // an older link's `shape:hz`: the shape only moves its cables
      const [a, b] = x.split(":");
      const [shape, hz] = b === undefined && !LFO_SHAPES.includes(a) ? [undefined, a] : [a, b];
      return { shape, hz: hz === undefined || hz === "" ? undefined : Number(hz) };
    });
  }
  if (fields.has("keys")) {
    state.keyboards = listed(fields, "keys").map((x) => {
      const [octave, velocity] = x.split(":");
      const num = (v) => (v === undefined || v === "" ? undefined : /^-?\d+$/.test(v) ? Number(v) : v);
      return { octave: num(octave), velocity: num(velocity) };
    });
  }
  if (fields.has("seq")) {
    state.sequencers = listed(fields, "seq").map((x) => {
      const [loop, bpm, length, seed, steps] = x.split(":");
      const num = (v) => (v === undefined || v === "" ? undefined : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
      const q = { loop, bpm: num(bpm), length: num(length), seed: num(seed) };
      if (steps !== undefined) {
        if (/^[0-9a-f]{32}$/.test(steps)) {
          const b = steps.match(/../g).map((h) => parseInt(h, 16));
          q.notes = b.map((v) => v >> 1); q.gates = b.map((v) => (v & 1) === 1);
        } else q.notes = steps;
      }
      return q;
    });
  }
  if (fields.has("pdb") && state.players[0]) state.players[0].db = Number(fields.get("pdb"));
  const end = (s) => {
    const m = END.exec(s);
    const dev = /^\d+$/.test(m[1]) ? +m[1] : KIND[m[1][0]], n = /^\d+$/.test(m[1]) ? 0 : +(m[1].slice(1) || 0);
    return { dev, ...(n ? { n } : {}), jack: m[2], ...(m[3] ? { ch: m[3] === "R" ? 1 : 0 } : {}) };
  };
  for (const c of listed(fields, "cables")) {
    const m = RACK_CABLE.exec(c);
    if (!m) { notes.push(`cable "${c}" is not n.jack-n.jack.colour`); continue; }
    state.cables.push({ from: end(m[1]), to: end(m[2]), color: readColor(m[3], colors, c, notes) });
  }
  for (const [key, v] of readVals(listed(fields, "vals"), notes, new RegExp(`^\\d+\\.${ID}$`))) {
    const i = key.indexOf("."), n = +key.slice(0, i), k = key.slice(i + 1);
    if (!state.devices[n] || state.devices[n].invalid !== undefined) { notes.push(`value "${key}": the rack has no device ${n}: left out`); continue; }
    state.devices[n].vals[k] = v;
  }
  return { state, notes, form: "rack" };
}

/** A cable end in the link: `n.jack`, `p.outL`, `0.in/R`. */
function endText(e) {
  return `${isModule(e.dev) ? `${LETTER[e.dev]}${nOf(e) || ""}` : e.dev}.${e.jack}${e.ch === 0 ? "/L" : e.ch === 1 ? "/R" : ""}`;
}

/**
 * The hash (without "#") of a clean state (validate's): phase 1's form for a rack of one device with both modules,
 * the default audio chain and its other cables on that device and not audio; else the `rack` form.
 */
export function formatRack(state, devices) {
  const ds = state.devices, cables = state.cables;
  const keys = state.keyboards || [], seqs = state.sequencers || [];
  if (ds.length === 1 && ds[0].patch !== null && state.players.length === 1 && isDefaultPlayer(state.players[0]) && state.speaker && !state.lfos.length && !keys.length && !seqs.length) {
    const chain = defaultChain(ds[0].device, devices);
    const rest = cables.filter((k) => !chain.some((c) => sameCable(c, k)));
    const roles = rolesOf(ds[0].device, null, devices);
    const ok = chain.every((c) => cables.some((k) => sameCable(c, k)))
      && rest.every((k) => k.from.dev === 0 && k.to.dev === 0 && (roles[k.from.jack] || {}).signal !== "audio" && (roles[k.to.jack] || {}).signal !== "audio");
    if (ok) {
      return formatHash({ device: ds[0].device, patch: ds[0].patch, route: ds[0].route || null,
        cables: rest.map((k) => ({ from: k.from.jack, to: k.to.jack, color: k.color })), vals: Object.entries(ds[0].vals || {}) });
    }
  }
  const parts = [`v=${VERSION}`, `rack=${ds.map((d) => [d.device, ...(d.patch === null ? [] : [d.patch]), ...(d.route ? [d.route] : [])].map(encodeURIComponent).join(":")).join(",")}`];
  const player = state.players.length > 0;
  if (!player || !state.speaker) parts.push(`modules=${player ? "player" : state.speaker ? "speaker" : "none"}`);
  if (state.players.length > 1 || (player && !isDefaultPlayer(state.players[0]))) parts.push(`players=${state.players.map((p) => `${p.source}:${p.db}`).join(",")}`);
  if (state.lfos.length) parts.push(`lfo=${state.lfos.map((l) => hzText(l.hz)).join(",")}`);
  if (keys.length) parts.push(`keys=${keys.map((k) => `${k.octave}:${k.velocity}`).join(",")}`);
  if (seqs.length) parts.push(`seq=${seqs.map((q) => `${q.loop}:${q.bpm}:${q.length}:${q.seed}${isLoop(q) ? "" : `:${stepsText(q)}`}`).join(",")}`);
  if (cables.length) parts.push(`cables=${cables.map((k) => `${endText(k.from)}-${endText(k.to)}.${k.color}`).join(",")}`);
  const vals = ds.flatMap((d, n) => Object.entries(d.vals || {}).map(([k, v]) => `${n}.${k}:${formatValue(v)}`));
  if (vals.length) parts.push(`vals=${vals.join(",")}`);
  return parts.join("&");
}

// ---------------------------------------------------------------- the file

/** The JSON file's `format` and `version` (docs/patching-multi.md, JSON export and import; D166), and its size limit. */
export const FILE_FORMAT = "owl-gen-patches-rack", FILE_VERSION = 1, FILE_MAX = 64 * 1024;
const FILE_KEYS = ["format", "version", "devices", "players", "speaker", "lfos", "keyboards", "sequencers", "cables", "player", "playerDb", "lfo"];
const DEVICE_KEYS = ["device", "patch", "route", "vals"];
const CABLE_KEYS = ["from", "to", "color"], END_KEYS = ["dev", "n", "jack", "ch"];

/**
 * The file's object (JSON.stringify it) of a clean state (validate's): the format and version, the devices (each
 * `device`, `patch`, `route` only when it is not the model's chosen one, `vals` the controls off their defaults),
 * both modules' flags and every cable, the audio chain included (as a `rack` link, D160). Nothing is implied.
 */
export function toFile(state) {
  const end = (e) => ({ dev: e.dev, ...(nOf(e) ? { n: nOf(e) } : {}), jack: e.jack, ...(e.ch === 0 || e.ch === 1 ? { ch: e.ch } : {}) });
  return {
    format: FILE_FORMAT, version: FILE_VERSION,
    devices: state.devices.map((d) => ({ device: d.device, patch: d.patch, ...(d.route ? { route: d.route } : {}), vals: { ...(d.vals || {}) } })),
    players: state.players.map((p) => ({ source: p.source, db: p.db })), speaker: !!state.speaker,
    lfos: state.lfos.map((l) => ({ hz: l.hz })),
    ...((state.keyboards || []).length ? { keyboards: state.keyboards.map((k) => ({ octave: k.octave, velocity: k.velocity })) } : {}),
    ...((state.sequencers || []).length ? { sequencers: state.sequencers.map((q) => ({ loop: q.loop, seed: q.seed, bpm: q.bpm, length: q.length,
      notes: [...q.notes], gates: q.gates.map((g) => (g ? "x" : ".")).join("") })) } : {}),
    cables: state.cables.map((k) => ({ from: end(k.from), to: end(k.to), color: k.color })),
  };
}

/** The file's text: toFile's object, indented by two spaces, with a final newline. */
export function fileText(state) {
  return JSON.stringify(toFile(state), null, 2) + "\n";
}

/**
 * A file's text read as the hash is: {state, notes, error}. The text is measured (at most FILE_MAX bytes, before
 * parsing) and parsed with JSON.parse only, never evaluated; a text too long, not JSON, not an object, of another
 * `format` or of a `version` this page does not know (a later one, or none) is refused: `error` says why, and
 * `state` is null (the page keeps its row). Anything else goes through `validate` with `opts` (as the hash, but
 * with no fallback device or patch: a file names its own), so the drops and their notes are the hash's; a key the
 * file's form does not have is left out with a note.
 */
export function fromFile(text, devices, models, opts = {}) {
  const refuse = (error) => ({ state: null, notes: [], error });
  if (typeof text !== "string") return refuse("the file is not text");
  const bytes = typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
  if (bytes > FILE_MAX) return refuse(`the file is ${Math.ceil(bytes / 1024)} KiB, over the ${FILE_MAX / 1024} KiB a rack file may have`);
  let obj;
  try { obj = JSON.parse(text); } catch (err) { return refuse(`the file is not JSON (${err.message})`); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return refuse("the file is not a rack file (not a JSON object)");
  if (obj.format !== FILE_FORMAT) {
    return refuse(obj.format === undefined ? `the file has no "format": not a rack file ("${FILE_FORMAT}")`
      : `the file's format is ${JSON.stringify(obj.format)}, not "${FILE_FORMAT}"`);
  }
  if (!Number.isInteger(obj.version) || obj.version < 1) return refuse(`the file's version ${JSON.stringify(obj.version)} is not a version of "${FILE_FORMAT}"`);
  if (obj.version > FILE_VERSION) return refuse(`the file is version ${obj.version} of "${FILE_FORMAT}", and this page reads version ${FILE_VERSION}: a later page wrote it`);
  const notes = [];
  for (const k of Object.keys(obj)) if (!FILE_KEYS.includes(k)) notes.push(`"${k}" is not part of a rack file: left out`);
  if (obj.devices !== undefined && !Array.isArray(obj.devices)) notes.push("devices is not a list: no device is read");
  if (obj.cables !== undefined && !Array.isArray(obj.cables)) notes.push("cables is not a list: no cable is read");
  for (const k of ["player", "speaker"]) if (obj[k] !== undefined && typeof obj[k] !== "boolean") notes.push(`${k} is not true or false: the row has one`);
  for (const k of ["players", "lfos", "keyboards", "sequencers"]) if (obj[k] !== undefined && !Array.isArray(obj[k])) notes.push(`${k} is not a list: it is left out`);
  // only the form's keys reach validate (a device entry's `invalid`, the state's `chain` are the link's own)
  const pick = (o, keys, what) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return o;
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (keys.includes(k)) out[k] = v; else notes.push(`${what} has "${k}", which is not part of a rack file: left out`);
    }
    return out;
  };
  const devs = Array.isArray(obj.devices) ? obj.devices.map((d, i) => pick(d, DEVICE_KEYS, `device ${i}`)) : [];
  const cables = Array.isArray(obj.cables) ? obj.cables.map((c, i) => {
    const k = pick(c, CABLE_KEYS, `cable ${i}`);
    return k && typeof k === "object" ? { ...k, ...(k.from ? { from: pick(k.from, END_KEYS, `cable ${i}'s from`) } : {}), ...(k.to ? { to: pick(k.to, END_KEYS, `cable ${i}'s to`) } : {}) } : k;
  }) : [];
  const state = { devices: devs, speaker: obj.speaker !== false, cables,
    ...(Array.isArray(obj.players) ? { players: obj.players } : { player: obj.player !== false, playerDb: obj.playerDb }),
    ...(Array.isArray(obj.lfos) ? { lfos: obj.lfos } : obj.lfo !== undefined ? { lfo: obj.lfo } : {}),
    ...(Array.isArray(obj.keyboards) ? { keyboards: obj.keyboards } : {}),
    ...(Array.isArray(obj.sequencers) ? { sequencers: obj.sequencers } : {}) };
  const v = validate(state, devices, models, { ...opts, fallback: {} });
  return { state: v.state, notes: [...notes, ...v.notes], error: null };
}
