// owl-gen-patches web page (DEL6): the AudioWorklet that runs the OWL patches of a rack, one per slot, and the
// cables patched between them. GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
// A patch is the OwlProgram web build (`make web`, WebSource/web.cpp): the same C++ the device runs, compiled
// to JavaScript by emscripten (asm.js, no separate .wasm). Its code arrives as text from the page and is
// evaluated here with its own `Module`, so a new patch is a new instance. It runs in blocks of 128 frames, the
// AudioWorklet quantum and the Genius block size: WEB_setup(rate, 128), then WEB_processBlock per quantum.
//
// Signal path: source (a built-in test signal, or the node's input: microphone or file) -> the patches (2 in / 2
// out) -> the master: DC blocker (5 Hz) -> master gain (and the fade around a load) -> soft clip above -2 dBFS.
// The DC blocker and the clip are for listening only: they are not part of the patch. On the rack page (task R2,
// D133-D137) a player module carries the source and a speaker module is the master, joined to the builds by
// audio cables; without them (the patch page) every build hears the source and the master is the sum of
// every build (D127), number for number the patch page's path.

const BLOCK = 128;
// A screen patch's frame (docs/screen.md, D187): the Genius and Magus OLED, 128 x 64, 1 bit, the firmware's layout
const SCREEN_W = 128, SCREEN_H = 64, SCREEN_BYTES = SCREEN_W * SCREEN_H / 8;
// Math and Number.isFinite as bindings of this script, looked up once: the per-sample loops then reach no global
// (in node's vm, where scripts/test-rack.mjs runs this file, each global lookup is a slow interceptor call)
const M = Math, isFin = Number.isFinite;

/** A built-in test signal, generated in the worklet so it needs no file. */
class Source {
  constructor(sr) {
    this.sr = sr;
    this.kind = "bass";
    this.t = 0;
    this.seed = 1;
    this.env = 0;
    this.phase = 0;
  }
  noise() {
    // xorshift32, uniform in [-1, 1)
    let x = this.seed;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 2147483648 - 1;
  }
  /** Fills l and r with `n` frames of the current test signal. */
  fill(l, r, n) {
    const sr = this.sr;
    for (let i = 0; i < n; i++, this.t++) {
      const t = this.t / sr;
      let v = 0, w;
      switch (this.kind) {
        case "bass": {
          // a 16-step saw bass line at 124 BPM, decaying notes
          const step = M.floor(t * 124 / 60 * 4);
          const notes = [33, 33, 45, 33, 36, 33, 43, 45, 33, 33, 45, 48, 31, 31, 43, 46];
          const pos = t * 124 / 60 * 4 - step;
          const f = 440 * M.pow(2, (notes[step % 16] - 69) / 12);
          this.phase = (this.phase + f / sr) % 1;
          v = (2 * this.phase - 1) * 0.5 * M.exp(-pos * 3);
          w = v;
          break;
        }
        case "drums": {
          // kick on the beats, snare on 2 and 4, hats on the eighths, 110 BPM
          const beat = t * 110 / 60;
          const b = beat % 1, e = (beat * 2) % 1, bar = M.floor(beat) % 4;
          const kick = M.sin(2 * M.PI * (50 * b + 120 * (1 - M.exp(-b * 30)) / 30)) * M.exp(-b * 8);
          const sn = bar % 2 === 1 ? this.noise() * M.exp(-b * 18) * 0.5 : 0;
          const hat = this.noise() * M.exp(-e * 60) * 0.15;
          v = 0.6 * kick + sn + hat;
          w = 0.6 * kick + sn - hat;
          break;
        }
        case "ramp": {
          // a unipolar phase ramp, 0 to 1 at 110 Hz (curvature-shaper's input 1); silence on input 2
          this.phase = (this.phase + 110 / sr) % 1;
          v = this.phase;
          w = 0;
          break;
        }
        case "clock": {
          // a 1 ms pulse at 1 on input 1, 4 times a second; silence on input 2 (the trigger input of
          // bernoulli-gate and the start trigger of poisson-cloud, whose input 2 would stop it)
          v = (this.t % (sr / 4)) < sr / 1000 ? 1 : 0;
          w = 0;
          break;
        }
        case "sine": {
          this.phase = (this.phase + 220 / sr) % 1;
          v = w = 0.5 * M.sin(2 * M.PI * this.phase);
          break;
        }
        case "noise":
          v = 0.3 * this.noise(); w = 0.3 * this.noise();
          break;
        default:
          v = w = 0;
      }
      l[i] = v;
      r[i] = w;
    }
  }
}

/** One OwlProgram web build, instantiated from its code text. */
async function instantiate(code, sr) {
  const Module = { print: () => {}, printErr: () => {} };
  const ready = new Promise((resolve) => { Module.onRuntimeInitialized = resolve; });
  // `performance` is not in every AudioWorkletGlobalScope: emscripten's clock() needs it.
  const perf = { now: () => currentTime * 1000 };
  // Nor is TextDecoder, which emscripten's string helpers construct at load: a byte-per-character one is
  // enough for the patch and parameter names.
  class Decoder {
    decode(a) { let s = ""; for (let i = 0; i < (a ? a.length : 0); i++) s += String.fromCharCode(a[i]); return s; }
  }
  // The undefined names keep emscripten from taking this scope for a browser window, a worker or node. Emscripten
  // 7 (D189) asks globalThis (globalThis.window, .process, .WorkerGlobalScope), so globalThis is shadowed too, by
  // a view of the real one without those names (in node, where the tests run the worklet, process is real).
  const hidden = new Set(["window", "document", "process", "require", "importScripts", "WorkerGlobalScope"]);
  const scope = new Proxy(globalThis, {
    get: (t, k) => (hidden.has(k) ? undefined : k === "performance" ? perf : t[k]),
    has: (t, k) => !hidden.has(k) && k in t,
  });
  const f = new Function("Module", "window", "document", "process", "require", "importScripts", "performance",
    "TextDecoder", "globalThis", code);
  f(Module, undefined, undefined, undefined, undefined, undefined, perf,
    typeof TextDecoder === "undefined" ? Decoder : TextDecoder, scope);
  await ready;
  Module._WEB_setup(sr, BLOCK);
  const ins = Module._malloc(8), outs = Module._malloc(8);
  const bufs = [0, 1, 2, 3].map(() => Module._malloc(BLOCK * 4));
  Module.HEAP32[ins >> 2] = bufs[0]; Module.HEAP32[(ins >> 2) + 1] = bufs[1];
  Module.HEAP32[outs >> 2] = bufs[2]; Module.HEAP32[(outs >> 2) + 1] = bufs[3];
  const view = (p) => Module.HEAPF32.subarray(p >> 2, (p >> 2) + BLOCK);
  const str = (p) => { if (!p) return null; let s = ""; const u = Module.HEAPU8; for (let k = p; u[k]; k++) s += String.fromCharCode(u[k]); return s; };
  // a screen patch (a MonochromeScreenPatch registered its draw callback in setup, D187): its frame buffer in the
  // heap; builds from before WEB_hasScreen have none
  const screen = typeof Module._WEB_hasScreen === "function" && Module._WEB_hasScreen() ? Module._malloc(SCREEN_BYTES) : 0;
  return { Module, ins, outs, bufs, view, str, screen };
}

/**
 * An empty device's stand-in for a build (issue118, D212): the build's shape (`Module`, `bufs`, `view`) over four
 * plain blocks, whose block copies its audio ins to its outs, sample for sample; no parameter, no button, no screen.
 */
function passThrough() {
  const blocks = [0, 1, 2, 3].map(() => new Float32Array(BLOCK));
  const Module = {
    _WEB_processBlock() { blocks[2].set(blocks[0]); blocks[3].set(blocks[1]); },
    _WEB_getButtons: () => 0, _WEB_setButton() {}, _WEB_getParameter: () => 0, _WEB_setParameter() {},
  };
  return { Module, bufs: [0, 1, 2, 3], view: (i) => blocks[i], str: () => null, screen: 0, empty: true };
}

/** An empty device's CV and gate pass-through (D212): each CV out takes the CV in of its rank among the device's
 * jacks (the first CV out the first CV in, ...), each gate out the gate in of its rank; {out jack: in jack}. */
function throughPairs(spec) {
  const jacks = (spec && spec.jacks) || [], pairs = {};
  const ids = (signal, dir) => jacks.filter((j) => j.signal === signal && j.dir === dir).map((j) => j.id);
  for (const signal of ["cv", "gate"]) {
    const ins = ids(signal, "in");
    ids(signal, "out").forEach((id, n) => { if (ins[n] !== undefined) pairs[id] = ins[n]; });
  }
  return pairs;
}

// ---------------------------------------------------------------- the rack: cables between jacks
//
// Graphical patching (docs/patching.md, docs/patching-multi.md section 2; docs/decisions.md D103-D108,
// D114-D117, D126-D128). The worklet holds the rack: a map from a slot id (a small integer the page assigns) to a
// build, and the order of the slots. Per quantum it runs every slot's build in that order, then applies the CV and
// gate cables for the next block: every cable, forward, backward, a self-patch or any loop, takes the previous
// block's value whatever the order (approved by the operator, ESC10), as on the hardware, where two devices'
// blocks are not in step.
//
// Audio (task R2, D133-D137): audio cables join audio jacks (one channel each: the Witch's stereo In and Out take
// two cables, a channel each, D133); the cables into one input are summed, sanitised and clamped to -1..1 (a
// codec's full scale). Audio needs the order: the slots run in a topological order of the audio cables between
// slots, ties by the row's order (`order`), so a forward chain is heard in the same quantum; a cable whose source
// runs later (one closing a loop, or a self-patch) carries its source's previous block (D134). A slot is a build
// or a module (D135): a player, whose outs L and R carry the source (once a rack has one, a build input without
// a cable is silent, even after the player is removed: issue84), or a speaker, whose ins L and R, summed over every speaker, are the master (once a rack has
// one, a build is heard only through it).
//
// MIDI (G6a, issue90, D205): a keyboard module (`load {module: "keyboard"}`) has one MIDI out, `midi`,
// carrying every event it plays; MIDI cables join it to MIDI inputs (the devices' USB sockets, the Genius's TRS
// jacks), MIDI to MIDI only. A `midi` message to a keyboard's slot puts the event on the queue of every build its
// cables reach, and each queue is drained through the build's WEB_processMidi just before that build's next block:
// the event is heard in the block after it was played, as the device's MIDI task feeds its patch between two audio
// blocks. A MIDI cable that goes (removed, or its keyboard or patch replaced) first sends a note off for every note
// its keyboard holds, so no note hangs.
//
// The keyboard's tones (issue125, D216): three audio outs, Saw, Sine and Square, one voice made here from the same
// `midi` messages: last-note priority (a note on puts its note last; a note off goes back to the latest note still
// held), silent (exactly 0) when none is held; the note's equal-tempered frequency (A4 = 440 Hz) moved by the last
// pitch bend (0xE0, +-2 semitones); a linear level ramp of KB_RAMP s on each note on from silence and on the last
// note off; the level scales with the note's velocity on OwlProgram's default velocity curve (velocityGain: velocity 127 is full level); KB_LEVEL (-6 dBFS) peak; saw and square band-limited by polyBLEP, all three from one phase. A keyboard
// with no audio cable only advances its phase and its ramp once a quantum.
//
// The sequencer (G6b, issue91, D208): a module with its own clock (`seq {bpm}`: a step a sixteenth note, bpm / 15
// steps a second, measured in quanta as the LFO is), or, while a gate cable reaches its clock in, one step on each
// rising edge there. It runs `length` (8 or 16) of its 16 steps, each a note (semitones above 0 V, 0..48) and a gate
// on or off. Its pitch out is the step's note at 1 V/octave (note / 12 V, on the LFO's 0..10 V scale) and its gate out
// is high (5 V) for the first half of a gated step (with the clock in: while the clock in is high); its MIDI out sends
// a note on (MIDI note 36 + the step's note, velocity 100) as its gate goes high and the note off as it goes low.
//
// Messages (the page to the worklet; `slot` absent means slot 0, the patch page's messages):
//   load {id, slot, code, values}   instantiate a build into the slot (replacing its build); answers ready or error
//   load {id, slot, module}         a module, "player" or "speaker", into the slot (at once, no fade); answers ready
//   load {id, slot, empty, name}    an empty device (issue118, D212): no build; its audio ins copied to its outs,
//                                   its CV and gate ins to its outs by rank (throughPairs); untimed, no parameter;
//                                   at once, no fade; answers ready {empty: true}
//   unload {id, slot}               drop the slot and its cables; answers cables (them dropped, "no such build")
//   param {slot, pid, value}        a control's value; button {slot, ids, value}: a press on the page
//   play {slot, on}                 a player's own output on or off (silent while off; the rack runs on, D175)
//   level {slot, db}                a player's output level (D178)
//   lfo {slot, hz, shape}           an LFO module's speed and shape (sine, triangle, saw, square, random; D178)
//   seq {slot, bpm, length, notes, gates}  a sequencer's clock (BPM 20..300), length (8, 16) and steps (D208); any
//                                   of them may be left out
//   midi {slot, status, d1, d2}     a keyboard module's event (D205): a channel message (status 0x80..0xef, its data
//                                   bytes 0..127), queued for every build the keyboard's MIDI cables reach; its
//                                   notes and pitch bend also play the keyboard's own tones (D216)
//   order {id, slots}               the processing order; answers order (the order kept)
//   cables {id, builds, cables, gains}, source {kind[, slot]}, gain {db}   the cables, the test signal (a player's own with `slot`, D181), the master volume
//   modules {on}                    the rack page's rack (issue92): a device input with no cable is silent even when the
//                                   row has no player; off (the default, the patch page's), it hears the source
//   budget {id, limit, grace, hold}  the CPU watchdog's limit (a share of the quantum), grace and hold (seconds)
//   screen {id, slot, pixels}       a screen patch's frame (D187): `pixels` (an ArrayBuffer of 1024 bytes, the
//                                   firmware page drawn by web/oled.js) is drawn on by the build's processScreen
//                                   and sent back, transferred, in the answer screen {id, slot, pixels, drawn}
//                                   (`drawn` false, the bytes unchanged, when the slot holds no screen patch)
// Answers: ready {id, slot, name, names, values, ms, module, screen (a screen patch)}, error {id, slot, message}, cables {id, cables,
// dropped, run}, order {id, slots, run} (`run`: the processing order, D134), budget {id, limit, grace, hold}, and
// about 20 times a second meter {peak (the master), slot, buttons, values, effective, presses (those of slot 0,
// else the first build in the order), cables, cpu (the rack's sum), slots: {<slot>: {kind, peak, and for a build
// buttons, values, effective, presses, cpu, age, midi (the MIDI events it took)}, a keyboard's {notes (held), sent
// (events played)}}}; from the watchdog, overload {slot, name, cpu, limit, slots,
// message} followed by the cables answer of an unload.
//
// The CPU budget (task R5, docs/patching-multi.md section 2): each build's WEB_processBlock is timed (`clock`:
// performance.now where the scope has it, else Date.now) and reported as a share of the quantum (128 /
// sampleRate), averaged over a window of about a second (`WINDOW` quanta); the rack's `cpu` is the sum of its
// builds' shares (the worklet's own work is not counted, as in web/data/rack-cost.json). The watchdog: when the sum
// stays over the limit (70%, ESC10) for `hold` seconds (2) of whole windows, counted only once the newest build is
// `grace` seconds old (5: V8's transient after a load, D139), the newest build is unloaded and the page told why,
// as tools/owl-bench unloads a patch over 85%. The only build of a rack is never unloaded (the patch page).
//
// The page sends a `cables` message: {builds: one spec per slot (an array indexed by slot id, an entry's `slot`
// overriding its index, or an object keyed by slot id), cables: [{from: {build: slot, jack}, to: {build: slot,
// jack}}], gains: {"<slot>:<jack>": 0..1}}. A build's spec is its device's jack data (web/devices.js: id, signal,
// dir, via, presses, atten, outs) and its volts, with the model's mapping on that device, its parameters and its
// outputs; `resolveJacks` turns it into the jacks' roles here. The list replaces the previous one; an empty list
// writes back every control value a cable had moved and lets go of every gate a cable held, and then nothing
// differs from a page without cables.
//
// Scaling (D104): a cable carries volts. An output at v (0..1) gives v x its device's CV out range, a gate out its
// gate level when high. An input sums the volts of its cables (D105), limits them to its range (0..Vin, the inputs
// are unipolar), and adds volts / Vin x its attenuation to its control's value, clamped 0..1. A gate in is high
// while any of its cables carries at least the input's threshold (2 V; gates are OR-ed, D105). Audio, CV and gate
// patch to each other; MIDI only to MIDI (D205). Audio to audio is full scale to full scale (ESC10). A gate out into a
// CV in gives 0 V low and its level (5 V) high. A CV out into a gate in reads low below 1 V and high above 2.5 V, the
// state held between the two (per cable). Control and audio convert at AUDIO_VOLTS volts for full scale (1.0), the
// control value read once per block: an audio out into a CV or gate in takes the last sample of the block, and a CV or
// gate out into an audio in is that value over AUDIO_VOLTS (limited to -1..1) held for the block. Every value read
// from a build is sanitised first: a non-finite one counts as 0.

const finite = (x) => (isFin(x) ? x : 0);
// the volts of an audio signal at full scale (1.0): 5 V, the peak of the 10 V peak-to-peak the devices' audio ports carry
const AUDIO_VOLTS = 5;
// a CV out read by a gate in: low below GATE_LOW volts, high above GATE_HIGH, the state kept between
const GATE_LOW = 1, GATE_HIGH = 2.5;
const clamp01 = (x) => M.min(1, M.max(0, finite(x)));

/** The volts of a CV output at `v` (0..1), on a device whose CV outs reach `vmax` volts (0 when it has none). */
function outVolts(v, vmax) {
  return clamp01(v) * (vmax || 0);
}

/** A CV input's contribution to its parameter, 0..1: `volts` (the sum of its cables) limited to 0..`vin`, over
 * `vin`, times the input's attenuation. */
function cvFraction(volts, vin, attenuation = 1) {
  if (!vin) return 0;
  return M.min(vin, M.max(0, finite(volts))) / vin * clamp01(attenuation);
}

/** Whether a gate input with threshold `threshold` (volts) reads `volts` as high. */
function gateHigh(volts, threshold) {
  return threshold !== null && threshold !== undefined && finite(volts) >= threshold;
}

/**
 * One build's jacks, from its spec: {id: role}. An output jack's role is {signal, dir: "out", pid} (a CV output:
 * the parameter routed to it, null when the model routes none: 0 V) or {signal: "gate", dir: "out", bit} (the
 * button bit routed to it), with `vmax` (its device's CV out range or gate level); an input jack's is {signal,
 * dir: "in", pid (CV: the parameter it adds to, found by its `via` in the model's mapping; null when none),
 * presses (gate: the OwlProgram buttons it presses), vmax (CV: its range; gate: its threshold), atten}. A Magus
 * port (dir "io") is an output when the model routes an output to it, else an input.
 */
function resolveJacks(spec) {
  const jacks = {}, v = spec.volts || {}, map = spec.map || {}, params = spec.params || [];
  for (const j of spec.jacks || []) {
    if (j.signal === "audio") {
      // an audio jack: its channel of the build (0 or 1), or "LR" for a stereo jack (D133)
      if (j.dir === "in" || j.dir === "out") jacks[j.id] = { signal: "audio", dir: j.dir, ch: audioChannel(j) };
      continue;
    }
    if (j.signal === "midi") {
      // a MIDI jack (D205): a USB socket or the Genius's TRS jacks, a MIDI input of the build
      if (j.dir === "in" || j.dir === "out") jacks[j.id] = { signal: "midi", dir: j.dir };
      continue;
    }
    const routed = (spec.outputs || []).find((o) => (j.outs || []).includes(o.at));
    if (j.dir === "out" || (j.dir === "io" && routed)) {
      const gate = j.signal === "gate";
      jacks[j.id] = { signal: j.signal, dir: "out", vmax: gate ? v.gateOut : j.signal === "cv" ? v.cvOut : null,
        pid: routed && routed.button === undefined ? routed.pid : null, bit: routed && routed.button !== undefined ? routed.button : null };
    } else if (j.dir === "in" || j.dir === "io") {
      const via = Object.entries(j.via || {});
      const p = via.length ? params.find((q) => map[q.name] && map[q.name].kind !== "none" && via.every(([k, x]) => map[q.name][k] === x)) : null;
      jacks[j.id] = { signal: j.signal, dir: "in", pid: p ? p.pid : null, presses: j.presses || [],
        vmax: j.signal === "gate" ? v.gateIn : j.signal === "cv" ? v.cvIn : null, atten: j.atten || null };
    }
  }
  return jacks;
}

/** An audio jack's channel: its `ch` (0, 1 or "LR"), else from its id ("inL" 0, "outR" 1, "in" a stereo jack). */
function audioChannel(j) {
  if (j.ch === 0 || j.ch === 1 || j.ch === "LR") return j.ch;
  return /L$/.test(j.id) ? 0 : /R$/.test(j.id) ? 1 : "LR";
}

// the modules' jacks (D135): the player's outs carry the source, the speaker's ins are the master; the LFO's out
// has three outs (D178): `out`, a unipolar CV of 0 to 10 V, `bipolar`, a CV of -5 to +5 V (the same signal less
// half the range), and `gate`, high (5 V) for the first half of the cycle
const LFO_VOLTS = 10, LFO_GATE_VOLTS = 5;
const MODULE_JACKS = {
  player: { outL: { signal: "audio", dir: "out", ch: 0 }, outR: { signal: "audio", dir: "out", ch: 1 } },
  speaker: { inL: { signal: "audio", dir: "in", ch: 0 }, inR: { signal: "audio", dir: "in", ch: 1 } },
  lfo: { out: { signal: "cv", dir: "out", pid: null, bit: null, vmax: LFO_VOLTS },
    bipolar: { signal: "cv", dir: "out", pid: null, bit: null, vmax: LFO_VOLTS / 2, bipolar: true },
    gate: { signal: "gate", dir: "out", pid: null, bit: null, vmax: LFO_GATE_VOLTS } },
  // the keyboard's MIDI out (D205), carrying every event it plays, and its tones (issue125, D216): mono audio
  // outs, `ch` the index of the keyboard's buffer
  keyboard: { midi: { signal: "midi", dir: "out" },
    saw: { signal: "audio", dir: "out", ch: 0 }, sine: { signal: "audio", dir: "out", ch: 1 }, square: { signal: "audio", dir: "out", ch: 2 } },
  // the sequencer's clock in (a gate, 2 V), pitch out (CV, 1 V/octave on the LFO's 10 V scale), gate out (5 V) and
  // MIDI out (D208)
  sequencer: { clock: { signal: "gate", dir: "in", pid: null, presses: [], vmax: 2 },
    pitch: { signal: "cv", dir: "out", pid: null, bit: null, vmax: LFO_VOLTS },
    gate: { signal: "gate", dir: "out", pid: null, bit: null, vmax: 5 }, midi: { signal: "midi", dir: "out" } },
};
// the sequencer's steps (16, `length` of them run), its notes' range (semitones above 0 V) and its MIDI notes' base
const SEQ_STEPS = 16, SEQ_NOTE_MAX = 48, SEQ_MIDI_BASE = 36, SEQ_VELOCITY = 100;
// the most MIDI events a build's queue holds between two of its blocks (a later one is dropped)
const MIDI_QUEUE = 256;
// the most quanta of an LFO's trace kept between two meter messages
const LFO_TRACE_MAX = 4096;
const LFO_SHAPES = ["sine", "triangle", "saw", "square", "random"];
// the keyboard's tones (issue125, D216): their peak level (-6 dBFS), the level ramp (s) and the pitch bend's range
// (semitones)
const KB_LEVEL = 0.5, KB_RAMP = 0.005, KB_BEND = 2;
// OwlProgram's default velocity curve (LibSource/VelocityCurve.h, the 72 dB range): gain = (m * velocity + b)^2
const VEL_B = 0.00803821, VEL_M = 0.00781072;
/** The gain, 0..1, of a note on's velocity `v` (1..127) on OwlProgram's default velocity curve. */
function velocityGain(v) {
  const root = VEL_M * v + VEL_B;
  return root * root;
}

/** polyBLEP: the correction of a unit step at phase 0 of a phase `t` (0..1) advancing `dt` a sample. */
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

/** A keyboard record's tone frequency: its latest held note's (else the last one's), moved by its bend, in Hz. */
function kbHz(kb) {
  return 440 * M.pow(2, ((kb.top & 127) - 69 + kb.bend) / 12);
}

/** An LFO's value, 0..1, at phase `ph` (0..1) for `shape`; the random shape moves from the point `from` to the point
 * `held` (smooth random: the cosine between them, reaching `held` as the phase wraps). */
function lfoValue(shape, ph, held, from) {
  switch (shape) {
    case "triangle": return ph < 0.5 ? 2 * ph : 2 - 2 * ph;
    case "saw": return ph;
    case "square": return ph < 0.5 ? 1 : 0;
    case "random": return from + (held - from) * (0.5 - 0.5 * M.cos(M.PI * ph));
    default: return 0.5 - 0.5 * M.cos(2 * M.PI * ph);
  }
}

/**
 * The processing order (D134): the slots of `order` that `has`, in a topological order of the audio `edges`
 * ([from, to] slot pairs; a self-patch is no edge), ties by `order`. When every slot left has a source still to
 * run (a loop), the first of them in `order` runs next: its cables from the slots after it carry their previous
 * block.
 */
function runOrder(order, edges, has = () => true) {
  const left = order.filter(has), ins = new Map(left.map((s) => [s, new Set()]));
  for (const [a, b] of edges) if (a !== b && ins.has(a) && ins.has(b)) ins.get(b).add(a);
  const out = [];
  while (left.length) {
    let i = left.findIndex((s) => [...ins.get(s)].every((a) => !left.includes(a)));
    if (i < 0) i = 0;
    out.push(left.splice(i, 1)[0]);
  }
  return out;
}

/** Why a cable between roles `a` and `b` cannot be made, or null when it can. */
function cableProblem(a, b) {
  if (!a) return "no such output jack";
  if (!b) return "no such input jack";
  if (a.dir !== "out") return "its source is not an output";
  if (b.dir !== "in") return "its destination is not an input";
  const known = (x) => x === "cv" || x === "gate" || x === "audio" || x === "midi";
  if (!known(a.signal) || !known(b.signal)) return `${known(a.signal) ? b.signal : a.signal} cables are not patched`;
  if ((a.signal === "midi") !== (b.signal === "midi")) return `${a.signal} to ${b.signal}: MIDI patches only to MIDI`;
  return null;
}

/** A slot id: a message's `slot` or a cable end's `build`, absent meaning 0 (the patch page); else -1. */
function slotId(x) {
  if (x === undefined || x === null) return 0;
  const n = typeof x === "string" && /^\d+$/.test(x) ? +x : x;
  return Number.isInteger(n) && n >= 0 && n <= 0xffff ? n : -1;
}

// the fade of the master around a load (D128): out over the quantum before the instantiation, in over FADE_IN
// quanta after the last pending build is ready
const FADE_IN = 4;

const clock = typeof performance !== "undefined" && performance && typeof performance.now === "function"
  ? () => performance.now() : () => Date.now();

// the CPU budget (task R5): the timing window, about a second of quanta; the watchdog's defaults
const WINDOW = M.max(1, M.round(sampleRate / BLOCK));
const QUANTUM_MS = BLOCK / sampleRate * 1000;
const BUDGET = { limit: 0.7, grace: 5, hold: 2 };

/** A share of the audio thread as the messages say it: "48%", under 10% with a decimal ("1.8%"). */
const pct = (x) => (x < 0.1 ? `${(M.round(x * 1000) / 10).toFixed(1)}%` : `${M.round(x * 100)}%`);

class OwlProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // the rack: slot id -> its record, a build ({kind: "build", p, control, inputs, held, cv, gates, pressed,
    // presses, seen, peak}) or a module ({kind: "player", out, peak}, {kind: "speaker", buf, peak}); `order` lists
    // the slots of the row, loaded or loading, in the row's order
    this.slots = new Map();
    this.order = [];
    this.plan = null; // the processing order and every input's audio sources, made again after any change (D134)
    this.tokens = new Map(); // slot -> the number of its latest load or unload (a newer one cancels an older load)
    this.queue = []; // loads waiting for the master's fade-out
    this.inFlight = 0; // loads instantiating
    this.fade = 1; // the master's fade, 0..1 (D128)
    this.cables = [];
    this.gains = {};
    this.source = new Source(sampleRate);
    this.useInput = false;
    this.src = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    // the device input channels a removed module's cable fed ("slot:ch", issue87): the module is gone from the audio
    // path and the input stays silent, not on the rack's own source
    this.cut = new Set();
    // the rack page's rack (`modules` message): its modules are the only sources, so a device input with no cable is
    // silent whether or not the row still has a player (issue92: a Player removed before the audio started)
    this.modular = false;
    this.mix = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    this.gain = M.pow(10, -6 / 20);
    this.dc = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    this.dcR = 1 - 2 * M.PI * 5 / sampleRate;
    this.peak = [0, 0];
    this.frames = 0;
    // the CPU budget: quanta processed, quanta in the current window, the watchdog's settings and its count of
    // whole windows over the limit
    this.quanta = 0;
    this.wq = 0;
    this.budget = { ...BUDGET };
    this.over = 0;
    this.port.onmessage = (e) => this.message(e.data);
  }

  /** Slot 0's build (the patch page's), or null. */
  get patch() {
    const b = this.slots.get(0);
    return b && b.kind === "build" ? b.p : null;
  }

  /** The slots with a record, in processing order: [[slot, record]]. */
  running() {
    return this.wiring().run;
  }

  /** The processing order and the audio sources of every input channel ({run, feeds: slot -> [[{b, ch}], [...]],
   * player, speaker}), made again after a load, an unload, a `cables` or an `order` message. */
  wiring() {
    if (this.plan) return this.plan;
    // the cables into an audio input; those from an audio output order the run and are sources heard (a control
    // cable's value is read once a block, after every build has run, and reaches its audio input a block later)
    const audio = this.cables.filter((k) => k.audio), fromAudio = audio.filter((k) => k.fromAudio);
    const run = runOrder(this.order, fromAudio.map((k) => [k.from.b, k.to.b]), (s) => this.slots.has(s))
      .map((s) => [s, this.slots.get(s)]);
    const feeds = new Map();
    for (const k of audio) {
      if (!feeds.has(k.to.b)) feeds.set(k.to.b, [[], []]);
      feeds.get(k.to.b)[k.to.ch].push(k.fromAudio ? { b: k.from.b, ch: k.from.ch } : { k });
    }
    this.plan = { run, feeds, player: run.some(([, r]) => r.kind === "player"), speaker: run.some(([, r]) => r.kind === "speaker"),
      sources: new Set(fromAudio.map((k) => k.from.b)) };
    return this.plan;
  }

  message(m) {
    if (!m || typeof m !== "object") return undefined;
    const slot = slotId(m.slot);
    if (["load", "unload", "param", "button"].includes(m.type) && slot < 0) {
      this.port.postMessage({ type: "error", id: m.id, slot: m.slot, message: `bad slot ${JSON.stringify(m.slot)}` });
      return undefined;
    }
    if (m.type === "load") return this.load(slot, m);
    if (m.type === "unload") this.unload(slot, m);
    else if (m.type === "param") {
      // the control's value; a parameter a cable moves gets it plus the cable's CV (the effective value)
      const b = this.slots.get(slot);
      if (!b || b.kind !== "build") return undefined;
      b.control[m.pid] = m.value;
      b.p.Module._WEB_setParameter(m.pid, m.pid in b.cv ? clamp01(m.value + b.cv[m.pid]) : m.value);
    } else if (m.type === "play") {
      // a player's output on or off (D175): off, its outs are silent and the rest of the rack plays on
      const b = this.slots.get(slot);
      if (!b || b.kind !== "player") return undefined;
      b.off = !m.on;
    } else if (m.type === "level") {
      // a player's output level, in dB (D178)
      const b = this.slots.get(slot);
      if (!b || b.kind !== "player" || !isFin(m.db)) return undefined;
      b.gain = M.pow(10, m.db / 20);
    } else if (m.type === "lfo") {
      // an LFO's speed (Hz, 0.01..20) and shape (D178)
      const b = this.slots.get(slot);
      if (!b || b.kind !== "lfo") return undefined;
      if (isFin(m.hz)) b.hz = M.min(20, M.max(0.01, m.hz));
      if (LFO_SHAPES.includes(m.shape)) b.shape = m.shape;
    } else if (m.type === "seq") {
      // a sequencer's clock, length and steps (D208)
      const b = this.slots.get(slot);
      if (!b || b.kind !== "sequencer") return undefined;
      if (isFin(m.bpm)) b.bpm = M.min(300, M.max(20, m.bpm));
      if (m.length === 8 || m.length === 16) b.length = m.length;
      if (Array.isArray(m.notes)) for (let i = 0; i < SEQ_STEPS; i++) b.pitch[i] = M.min(SEQ_NOTE_MAX, M.max(0, M.round(finite(m.notes[i]))));
      if (Array.isArray(m.gates)) for (let i = 0; i < SEQ_STEPS; i++) b.on[i] = !!m.gates[i];
      if (b.step >= b.length) b.step %= b.length;
    } else if (m.type === "midi") {
      this.midi(slot, m);
    } else if (m.type === "button") {
      // a press on the page; a button a gate cable holds stays pressed when the page lets go (ORed, as a gate in
      // with its button on the device)
      const b = this.slots.get(slot);
      if (!b || b.kind !== "build") return undefined;
      for (const id of m.ids) {
        b.held = m.value ? b.held | (1 << id) : b.held & ~(1 << id);
        if (b.pressed[id]) continue;
        b.p.Module._WEB_setButton(id, m.value ? 1 : 0);
      }
    } else if (m.type === "order") {
      this.setOrder(m);
    } else if (m.type === "cables") {
      this.setCables(m);
    } else if (m.type === "source") {
      // a player's own source when the message names its slot (D181: each player has one), else the rack's (the
      // patch page's, and a rack without a player, D127) and every player's
      const b = m.slot !== undefined ? this.slots.get(slot) : null;
      for (const r of b ? [b] : [this, ...[...this.slots.values()].filter((x) => x.kind === "player")]) {
        if (r !== this && r.kind !== "player") continue;
        r.useInput = m.kind === "input";
        r.source.kind = m.kind;
      }
    } else if (m.type === "modules") {
      this.modular = !!m.on;
    } else if (m.type === "gain") {
      this.gain = M.pow(10, m.db / 20);
    } else if (m.type === "budget") {
      this.setBudget(m);
    } else if (m.type === "screen") {
      this.screen(slot, m);
    }
    return undefined;
  }

  /**
   * A `screen`: the slot's screen patch draws its frame (processScreen, through WEB_drawScreen) over the page's
   * buffer, between two audio blocks (a message never interrupts process()); its time counts in the slot's CPU
   * share, as the device's screen task shares the processor with the audio. Answered at once, so the page asks
   * for the next frame only once this one is back (D187: no queue).
   */
  screen(slot, m) {
    const b = this.slots.get(slot);
    // (an ArrayBuffer of any realm: the tests post from node's main context into the worklet's vm)
    const isBuf = Object.prototype.toString.call(m.pixels) === "[object ArrayBuffer]";
    const buf = isBuf && m.pixels.byteLength === SCREEN_BYTES ? m.pixels : new ArrayBuffer(SCREEN_BYTES);
    let drawn = false;
    if (b && b.kind === "build" && b.p.screen) {
      const p = b.p, px = new Uint8Array(buf);
      const t0 = clock();
      p.Module.HEAPU8.set(px, p.screen);
      p.Module._WEB_drawScreen(p.screen, SCREEN_W, SCREEN_H);
      px.set(p.Module.HEAPU8.subarray(p.screen, p.screen + SCREEN_BYTES));
      b.t += clock() - t0;
      drawn = true;
    }
    this.port.postMessage({ type: "screen", id: m.id, slot, pixels: buf, drawn }, [buf]);
  }

  /**
   * A `load`: while another slot plays, the master fades out over the next quantum and the build is
   * instantiated after it (D128); else at once, as the patch page did. Loading into a slot that has a build
   * replaces it: the old build plays until its replacement starts instantiating, and its cables go with it
   * (silently: the page sends the list again after `ready`, D114). The slot keeps its place in the order; a new
   * slot joins at the end. A module (`m.module`) needs no code and does not stall: it is put in at once (D135).
   * Resolves once the build is ready or has failed (for the tests).
   */
  load(slot, m) {
    const token = (this.tokens.get(slot) || 0) + 1;
    this.tokens.set(slot, token);
    if (m.module !== undefined) return Promise.resolve(this.module(slot, m));
    if (m.empty) return Promise.resolve(this.empty(slot, m));
    if (!this.order.includes(slot)) this.order.push(slot);
    const others = this.running().some(([s]) => s !== slot);
    if (others && this.fade > 0) return new Promise((resolve) => this.queue.push({ slot, m, token, resolve }));
    return this.start(slot, m, token);
  }

  /** A module into a slot (replacing what it held, whose cables go), answered `ready` at once, or `error`. */
  module(slot, m) {
    if (!Object.hasOwn(MODULE_JACKS, m.module)) {
      this.port.postMessage({ type: "error", id: m.id, slot, message: `no such module ${JSON.stringify(m.module)}` });
      return;
    }
    // a load of the slot still waiting for the fade is cancelled by the new token
    this.queue = this.queue.filter((l) => l.slot !== slot || (l.resolve(), false));
    if (!this.order.includes(slot)) this.order.push(slot);
    this.drop(slot);
    const two = () => [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    // a new player starts on the rack's source (the last `source` without a slot), until the page gives it its own
    const own = new Source(sampleRate);
    own.kind = this.source.kind;
    this.place(slot, m.module === "player" ? { kind: "player", out: two(), peak: [0, 0], gain: 1, source: own, useInput: this.useInput }
      : m.module === "lfo" ? { kind: "lfo", hz: 0.5, shape: "sine", ph: 0, from: 0.5, held: 0.5, value: 0, high: false, peak: [0, 0], trace: { out: [], bipolar: [], gate: [] } }
      : m.module === "keyboard" ? { kind: "keyboard", notes: new Map(), sent: 0, peak: [0, 0],
        // its tones (D216): the buffers of Saw, Sine and Square; the phase, the level ramp, the note (`top`, kept
        // after its note off for the ramp down) and the bend in semitones
        out: [new Float32Array(BLOCK), new Float32Array(BLOCK), new Float32Array(BLOCK)], ph: 0, env: 0, top: 69, bend: 0, vel: 1 }
      : m.module === "sequencer" ? { kind: "sequencer", bpm: 120, length: 16, pitch: new Array(SEQ_STEPS).fill(0), on: new Array(SEQ_STEPS).fill(false),
        step: -1, ph: 0, clockHigh: false, clockWas: false, high: false, value: 0, notes: new Map(), sent: 0, steps: 0, peak: [0, 0] }
      : { kind: "speaker", buf: two(), peak: [0, 0] });
    this.port.postMessage({ type: "ready", id: m.id, slot, module: m.module, name: m.module, names: {}, values: {}, ms: 0 });
  }

  /**
   * An empty device into a slot (`load {empty: true}`, issue118, D212), replacing what it held (whose cables go): a
   * build record over passThrough(), so its jacks and cables are a build's, put in at once (nothing instantiates:
   * no fade) and answered `ready` (`empty`); its block is not timed and the watchdog leaves it out, so it costs no
   * CPU budget.
   */
  empty(slot, m) {
    this.queue = this.queue.filter((l) => l.slot !== slot || (l.resolve(), false));
    if (!this.order.includes(slot)) this.order.push(slot);
    this.drop(slot);
    const name = typeof m.name === "string" && m.name ? m.name : "No patch";
    this.place(slot, { kind: "build", empty: true, p: passThrough(), name, control: {}, inputs: [], held: 0, cv: {}, gates: {},
      pressed: {}, presses: {}, seen: 0, peak: [0, 0], t: 0, q: 0, cpu: 0, born: this.quanta, midi: [], midiIn: 0, pairs: {}, thru: {} });
    this.port.postMessage({ type: "ready", id: m.id, slot, name, names: {}, values: {}, ms: 0, screen: false, empty: true });
  }

  /** A slot's new record joins the rack (the master's DC blocker starts again in an empty rack). */
  place(slot, rec) {
    this.slots.set(slot, rec);
    this.plan = null;
    if (this.slots.size === 1) this.dc.forEach((s) => { s.x = 0; s.y = 0; });
  }

  /** Instantiate a load whose turn has come: drop the slot's old build, then build the new one. */
  async start(slot, m, token) {
    if (this.tokens.get(slot) !== token) return;
    this.drop(slot);
    this.inFlight++;
    try {
      const t0 = clock();
      const p = await instantiate(m.code, sampleRate);
      const ms = clock() - t0;
      if (this.tokens.get(slot) !== token) return; // unloaded, or loaded again, meanwhile
      const names = {}, values = {};
      for (let pid = 0; pid < 40; pid++) {
        const n = p.str(p.Module._WEB_getParameterName(pid));
        if (n) { names[pid] = n; values[pid] = p.Module._WEB_getParameter(pid); }
      }
      if (m.values) for (const [pid, v] of Object.entries(m.values)) p.Module._WEB_setParameter(+pid, v);
      // the slot's control values (the page's, else the build's defaults), its input parameters (registered, the
      // name not ending in ">"); a new build starts without cables (the page sends them again)
      const control = { ...values, ...(m.values || {}) };
      const inputs = Object.keys(names).map(Number).filter((pid) => !names[pid].endsWith(">"));
      // its timing (task R5): `t` ms and `q` quanta in the current window, `cpu` the last whole window's share,
      // `born` the quantum it joined at
      const name = p.str(p.Module._WEB_getPatchName());
      this.place(slot, { kind: "build", p, name, control, inputs, held: 0, cv: {}, gates: {}, pressed: {}, presses: {},
        seen: 0, peak: [0, 0], t: 0, q: 0, cpu: null, born: this.quanta, midi: [], midiIn: 0 });
      this.port.postMessage({ type: "ready", id: m.id, slot, name, names, values, ms, screen: !!p.screen });
    } catch (err) {
      if (this.tokens.get(slot) === token) {
        this.port.postMessage({ type: "error", id: m.id, slot, message: String(err && err.message || err) });
      }
    } finally {
      this.inFlight--;
    }
  }

  /** Start every queued load (after the fade-out quantum, or when nothing plays any more). */
  flush() {
    const q = this.queue;
    this.queue = [];
    for (const l of q) this.start(l.slot, l.m, l.token).then(l.resolve, l.resolve);
  }

  /** Remove a slot's record and its cables, restoring what they drove in the other slots; returns the cables. */
  drop(slot) {
    const gone = this.cables.filter((k) => k.from.b === slot || k.to.b === slot);
    // what the slot fed with audio goes silent; what fed the slot, and the slot itself, are forgotten
    for (const k of gone) if (k.audio && k.from.b === slot && k.to.b !== slot) this.cut.add(`${k.to.b}:${k.to.ch}`);
    for (const x of [...this.cut]) if (x.startsWith(`${slot}:`)) this.cut.delete(x);
    // a keyboard's notes still held end on the builds its cables reached (D205)
    this.releaseMidi(gone);
    if (gone.length) this.cables = this.cables.filter((k) => !gone.includes(k));
    this.slots.delete(slot);
    this.plan = null;
    this.release();
    return gone;
  }

  /** An `unload`: the slot leaves the map and the order (a pending load of it is cancelled); its cables are
   * answered as dropped, the others kept. */
  unload(slot, m) {
    this.tokens.set(slot, (this.tokens.get(slot) || 0) + 1);
    const queued = this.queue.filter((l) => l.slot === slot);
    this.queue = this.queue.filter((l) => l.slot !== slot);
    for (const l of queued) l.resolve();
    this.order = this.order.filter((s) => s !== slot);
    const gone = this.drop(slot);
    this.port.postMessage({ type: "cables", id: m.id, slot, cables: this.cables.map((k) => k.cable),
      dropped: gone.map((k) => ({ cable: k.cable, reason: "no such build" })), run: this.running().map(([s]) => s) });
  }

  /** An `order`: the slots named, in that order (unknown or repeated ones left out), then any the list leaves
   * out, in their previous order, so no build stops by omission. */
  setOrder(m) {
    const seen = new Set(), next = [];
    for (const x of Array.isArray(m.slots) ? m.slots : []) {
      const s = slotId(x);
      if (s >= 0 && this.order.includes(s) && !seen.has(s)) { seen.add(s); next.push(s); }
    }
    for (const s of this.order) if (!seen.has(s)) next.push(s);
    this.order = next;
    this.plan = null;
    this.port.postMessage({ type: "order", id: m.id, slots: next.slice(), run: this.running().map(([s]) => s) });
  }

  /** The samples of output channel `ch` of slot record `r` as they are now: a build's last block, a player's. */
  static outBuf(r, ch) {
    if (r.kind === "build") return r.p.view(r.p.bufs[2 + ch]);
    if (r.kind === "player" || r.kind === "keyboard") return r.out[ch];
    return null;
  }

  /** The peak of `src` from `pk` on, each sample not finite counting as 0; and adds `src` into `mix` unless null. */
  static peakOf(src, mix, pk) {
    for (let i = 0; i < src.length; i++) {
      const x = isFin(src[i]) ? src[i] : 0;
      if (mix) mix[i] += x;
      const a = M.abs(x);
      if (a > pk) pk = a;
    }
    return pk;
  }

  /** Sum the audio sources `from` ([{b, ch}]) into `dst`, each sample not finite counting as 0; then, for a build's
   * input, clamp to -1..1 (a codec's full scale, D136). */
  gather(dst, from, clampIt) {
    dst.fill(0);
    for (const f of from) {
      // a CV or gate cable: its value as a constant
      if (f.k) { if (f.k.dc) for (let i = 0; i < dst.length; i++) dst[i] += f.k.dc; continue; }
      const r = this.slots.get(f.b), src = r && OwlProcessor.outBuf(r, f.ch);
      if (!src) continue;
      for (let i = 0; i < dst.length; i++) { const x = src[i]; if (isFin(x)) dst[i] += x; }
    }
    if (clampIt) for (let i = 0; i < dst.length; i++) { const x = dst[i]; dst[i] = x > 1 ? 1 : x < -1 ? -1 : x; }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const n = out[0].length;
    const plan = this.wiring(), run = plan.run;
    if (!run.length || n !== BLOCK) {
      for (const ch of out) ch.fill(0);
      if (this.queue.length) this.flush();
      return true;
    }
    // the source, once per quantum: for every build (D127), or the players' outs (D135)
    const [sl, sr] = this.src;
    const input = inputs[0];
    if (this.useInput) {
      if (input && input.length) {
        sl.set(input[0]);
        sr.set(input[1] || input[0]);
      } else { sl.fill(0); sr.fill(0); }
    } else {
      this.source.fill(sl, sr, n);
    }
    const mix = this.mix;
    mix[0].fill(0); mix[1].fill(0);
    // what is heard: the speakers' ins when the rack has a speaker, else every build's outs (D127)
    const heard = plan.speaker ? "speaker" : "build";
    for (const [s, b] of run) {
      const feeds = plan.feeds.get(s);
      let o;
      if (b.kind === "player") {
        if (b.off) { b.out[0].fill(0); b.out[1].fill(0); }
        else {
          // its own source (D181): a test signal, or the node's input (the microphone or a file)
          const [l, r] = b.out;
          if (b.useInput) {
            if (input && input.length) { l.set(input[0]); r.set(input[1] || input[0]); } else { l.fill(0); r.fill(0); }
          } else b.source.fill(l, r, n);
          const g = b.gain ?? 1;
          if (g !== 1) for (let i = 0; i < n; i++) { l[i] *= g; r[i] *= g; }
        }
        o = b.out;
      } else if (b.kind === "lfo") {
        // a control-rate LFO (D178): its value once a quantum; a new random point at each wrap, the one the random shape
        // has been moving to becoming the one it moves from
        b.ph += b.hz * n / sampleRate;
        if (b.ph >= 1) { b.ph -= M.floor(b.ph); b.from = b.held; b.held = M.random(); }
        b.value = lfoValue(b.shape, b.ph, b.held, b.from);
        b.high = b.ph < 0.5;
        b.peak = [M.max(b.peak[0], b.value), M.max(b.peak[1], b.value)];
        // each out's volts this quantum, for the header's traces (sent with the next meter message)
        if (b.trace.out.length < LFO_TRACE_MAX) {
          b.trace.out.push(b.value * LFO_VOLTS);
          b.trace.bipolar.push(b.value * LFO_VOLTS - LFO_VOLTS / 2);
          b.trace.gate.push(b.high ? LFO_GATE_VOLTS : 0);
        }
        continue;
      } else if (b.kind === "sequencer") {
        this.sequence(s, b, n);
        continue;
      } else if (b.kind === "keyboard") {
        // its tones (D216), made only while an audio cable takes them; its meter: the level of its audio outs
        const before = b.env;
        this.tones(b, n, plan.sources.has(s));
        const level = M.max(before, b.env) * KB_LEVEL;
        b.peak = [M.max(b.peak[0], level), M.max(b.peak[1], level)];
        continue;
      } else if (b.kind === "speaker") {
        for (let c = 0; c < 2; c++) this.gather(b.buf[c], feeds ? feeds[c] : [], false);
        o = b.buf;
      } else {
        const p = b.p;
        for (let c = 0; c < 2; c++) {
          const dst = p.view(p.bufs[c]);
          // an input channel with audio cables hears them; one without, the source, unless the rack has a player or a removed module fed it
          if (feeds && feeds[c].length) this.gather(dst, feeds[c], true);
          else if (plan.player || this.modular || this.cut.has(`${s}:${c}`)) dst.fill(0);
          else dst.set(this.src[c]);
        }
        // the MIDI its cables brought since its last block (D205), before this block
        if (b.empty) {
          // an empty device (D212): its ins copied to its outs, untimed (no CPU share); MIDI it takes is dropped
          if (b.midi.length) this.drainMidi(b);
          p.Module._WEB_processBlock();
        } else {
          const t0 = clock();
          if (b.midi.length) this.drainMidi(b);
          p.Module._WEB_processBlock(p.ins, p.outs);
          b.t += clock() - t0;
          b.q++;
        }
        // the buttons a patch set in any block since the last meter message, so a gate output of a few ms shows
        b.seen |= p.Module._WEB_getButtons();
        o = [p.view(p.bufs[2]), p.view(p.bufs[3])];
      }
      const into = b.kind === heard;
      for (let c = 0; c < 2; c++) b.peak[c] = OwlProcessor.peakOf(o[c], into ? mix[c] : null, b.peak[c]);
    }
    // every build has run: the CV and gate cables set the inputs for the next block
    if (this.cables.length) this.applyCables();
    // the master's fade: out over this quantum when loads wait, held at 0 while any instantiates, then in
    const g0 = this.fade;
    let g1 = g0;
    if (this.queue.length) g1 = 0;
    else if (this.inFlight === 0 && g0 < 1) g1 = M.min(1, g0 + 1 / FADE_IN);
    const lim = M.pow(10, -2 / 20);
    for (let c = 0; c < 2; c++) {
      const dst = out[c] || out[0], src = mix[c], s = this.dc[c];
      let pk = this.peak[c];
      for (let i = 0; i < n; i++) {
        const x = src[i];
        const y = x - s.x + this.dcR * s.y;
        s.x = x; s.y = y;
        let v = y * this.gain;
        if (g0 !== 1 || g1 !== 1) v *= g0 + (g1 - g0) * (i + 1) / n;
        const a = M.abs(v);
        if (a > lim) v = M.sign(v) * (lim + (1 - lim) * M.tanh((a - lim) / (1 - lim)));
        dst[i] = v;
        if (a > pk) pk = a;
      }
      this.peak[c] = pk;
    }
    this.fade = g1;
    this.frames += n;
    if (this.frames >= sampleRate / 20) this.meter(run);
    this.quanta++;
    if (++this.wq >= WINDOW) this.window();
    // faded out: the waiting loads instantiate now (the stall falls between this quantum and the next)
    if (this.queue.length) this.flush();
    return true;
  }

  /** The meter message: the master's peaks, every slot's state, and slot 0's (else the first build's) at the
   * top level, as the patch page reads it. */
  meter(run) {
    const slots = {};
    let cpuSum = 0;
    for (const [s, b] of run) {
      if (b.kind !== "build") {
        slots[s] = b.kind === "lfo" ? { kind: b.kind, peak: b.peak.slice(), trace: b.trace }
          : b.kind === "keyboard" ? { kind: b.kind, peak: b.peak.slice(), notes: b.notes.size, sent: b.sent }
          : b.kind === "sequencer" ? { kind: b.kind, peak: b.peak.slice(), step: b.step, steps: b.steps, high: b.high, notes: b.notes.size, sent: b.sent }
          : { kind: b.kind, peak: b.peak.slice() };
        b.peak = [0, 0];
        if (b.kind === "lfo") b.trace = { out: [], bipolar: [], gate: [] };
        continue;
      }
      const M = b.p.Module;
      const buttons = b.seen | M._WEB_getButtons();
      b.seen = 0;
      const values = {};
      for (let pid = 0; pid < 40; pid++) values[pid] = M._WEB_getParameter(pid);
      // each input parameter's effective value (its control plus its cables' CV, D104)
      const effective = {};
      for (const pid of b.inputs) effective[pid] = pid in b.cv ? clamp01(b.control[pid] + b.cv[pid]) : b.control[pid];
      // its share of the quantum: the last whole window's, else the current one's so far (task R5)
      const cpu = b.cpu !== null ? b.cpu : b.q ? b.t / (b.q * QUANTUM_MS) : 0;
      cpuSum += cpu;
      slots[s] = { kind: "build", peak: b.peak.slice(), buttons, gated: Object.keys(b.pressed).reduce((m, id) => m | (1 << +id), 0), values, effective, presses: { ...b.presses },
        cpu, age: (this.quanta - b.born) * BLOCK / sampleRate, midi: b.midiIn };
      b.peak = [0, 0];
    }
    const builds = run.filter(([, b]) => b.kind === "build").map(([s]) => s);
    const first = builds.includes(0) ? 0 : builds.length ? builds[0] : null;
    const top = first === null ? { buttons: 0, values: {}, effective: {}, presses: {} } : slots[first];
    const cables = this.cables.map((k) => ({ from: k.from.key, to: k.to.key, volts: k.volts, edges: k.edges }));
    this.port.postMessage({ type: "meter", peak: this.peak.slice(), slot: first, buttons: top.buttons,
      values: top.values, effective: top.effective, presses: top.presses, cables, cpu: cpuSum, slots });
    this.peak = [0, 0];
    this.frames = 0;
  }

  /** A `budget` message: the watchdog's limit (a share of the quantum, > 0; null or 0 turns it off), grace and hold
   * (seconds, >= 0); a field left out keeps its value. Answered with the settings. */
  setBudget(m) {
    const b = this.budget;
    if (m.limit === null || m.limit === 0) b.limit = null;
    else if (isFin(m.limit) && m.limit > 0) b.limit = m.limit;
    if (isFin(m.grace) && m.grace >= 0) b.grace = m.grace;
    if (isFin(m.hold) && m.hold >= 0) b.hold = m.hold;
    this.over = 0;
    this.port.postMessage({ type: "budget", id: m.id, ...b });
  }

  /**
   * The end of a timing window (about a second): every build's share of the quantum over it becomes its `cpu`, and
   * the watchdog counts the window if the rack's sum is over the limit, the rack has two builds or more, none is
   * loading and the newest was at least `grace` seconds old when the window began; any other window resets the
   * count. After `hold` seconds of counted windows in a row the newest build is unloaded: an `overload` message,
   * then the unload's `cables` answer.
   */
  window() {
    const start = this.quanta - this.wq;
    this.wq = 0;
    let sum = 0, n = 0, newest = null;
    for (const [s, b] of this.slots) {
      // an empty device (D212) costs nothing and is never the one unloaded
      if (b.kind !== "build" || b.empty) continue;
      if (b.q) b.cpu = b.t / (b.q * QUANTUM_MS);
      b.t = 0; b.q = 0;
      sum += b.cpu || 0;
      n++;
      if (!newest || b.born >= newest[1].born) newest = [s, b];
    }
    const { limit, grace, hold } = this.budget;
    const counts = limit !== null && n > 1 && !this.inFlight && !this.queue.length &&
      start - newest[1].born >= grace * sampleRate / BLOCK;
    // the whole windows that make `hold` seconds (at least one)
    const need = M.max(1, M.ceil(hold * sampleRate / (WINDOW * BLOCK) - 1e-9));
    this.over = counts && sum > limit ? this.over + 1 : 0;
    if (this.over < need) return;
    this.over = 0;
    const [slot, b] = newest, shares = {};
    for (const [s, r] of this.slots) if (r.kind === "build") shares[s] = r.cpu || 0;
    const secs = M.round(need * WINDOW * BLOCK / sampleRate * 10) / 10;
    this.port.postMessage({ type: "overload", slot, name: b.name, cpu: sum, limit, slots: shares,
      message: `${b.name} was unloaded: the rack took ${pct(sum)} of the audio thread for ${secs} s, over its limit of ${pct(limit)}` });
    this.unload(slot, {});
  }

  /** The specs of a `cables` message by slot: an array indexed by slot (an entry's `slot` overriding its index),
   * or an object keyed by slot. */
  static specs(builds) {
    const by = new Map();
    if (Array.isArray(builds)) builds.forEach((s, i) => { if (s) by.set(s.slot !== undefined ? slotId(s.slot) : i, s); });
    else if (builds && typeof builds === "object") for (const [k, s] of Object.entries(builds)) if (s) by.set(slotId(k), s);
    return by;
  }

  /** The `cables` message: resolve every slot's jacks, keep the cables that can be made, restore the rest. */
  setCables(m) {
    const specs = OwlProcessor.specs(m.builds);
    const roles = new Map();
    for (const [s, r] of this.slots) {
      roles.set(s, r.kind !== "build" ? MODULE_JACKS[r.kind] : specs.has(s) ? resolveJacks(specs.get(s)) : {});
      if (r.empty) { r.pairs = throughPairs(specs.get(s)); r.thru = {}; }
    }
    let kept = [];
    const dropped = [];
    for (const c of Array.isArray(m.cables) ? m.cables : []) {
      const fb = c && c.from ? slotId(c.from.build) : -1, tb = c && c.to ? slotId(c.to.build) : -1;
      const a = roles.has(fb) ? roles.get(fb)[c.from.jack] : undefined, z = roles.has(tb) ? roles.get(tb)[c.to.jack] : undefined;
      const missing = [fb, tb].find((s) => !this.slots.has(s));
      const why = missing !== undefined ? (this.order.includes(missing) ? "its build is loading" : "no such build") : cableProblem(a, z);
      if (why) { dropped.push({ cable: c, reason: why }); continue; }
      kept.push({ cable: c, audio: z.signal === "audio", fromAudio: a.signal === "audio", midi: a.signal === "midi", dc: 0, on: false, from: { b: fb, key: `${fb}:${c.from.jack}`, jack: c.from.jack, role: a, ch: a.ch },
        to: { b: tb, key: `${tb}:${c.to.jack}`, jack: c.to.jack, role: z, ch: z.ch }, volts: 0, high: false, edges: 0 });
    }
    kept = this.channels(kept, dropped);
    // the MIDI cables this list no longer has: their keyboards' held notes end first (D205)
    const key = (k) => `${k.from.key}>${k.to.key}`, now = new Set(kept.filter((k) => k.midi).map(key));
    this.releaseMidi(this.cables.filter((k) => k.midi && !now.has(key(k))));
    this.cables = kept;
    this.gains = m.gains || {};
    this.plan = null;
    // the presses of each gate input, counted from this list on (the meter reports them)
    for (const b of this.slots.values()) if (b.kind === "build") b.presses = {};
    this.release();
    this.port.postMessage({ type: "cables", id: m.id, cables: kept.map((k) => k.cable), dropped, run: this.running().map(([s]) => s) });
  }

  /**
   * The channels of the audio cables on stereo jacks (D133): an end on a stereo jack takes the channel it names
   * (`ch` 0 or 1), else the first one free, in the list's order after the named ones; a cable that finds both
   * channels of a stereo end taken is dropped. The kept cable is answered with its ends' channels. Returns the
   * kept list.
   */
  channels(kept, dropped) {
    for (;;) {
      const taken = new Map(), bad = new Set();
      const ends = [];
      for (const k of kept) {
        for (const [e, side] of [[k.from, "from"], [k.to, "to"]]) if (e.role.ch === "LR") ends.push({ k, e, side, want: k.cable[side].ch });
      }
      // the named channels first, then the others in the list's order
      for (const pass of [true, false]) {
        for (const x of ends) {
          const named = x.want === 0 || x.want === 1;
          if (named !== pass || bad.has(x.k)) continue;
          const t = taken.get(x.e.key) || [false, false];
          const ch = named ? x.want : t.indexOf(false);
          if (ch < 0 || t[ch]) { bad.add(x.k); continue; }
          t[ch] = true;
          taken.set(x.e.key, t);
          x.e.ch = ch;
        }
      }
      if (!bad.size) break;
      for (const k of bad) {
        dropped.push({ cable: k.cable, reason: "its stereo jack has a cable on each channel" });
      }
      kept = kept.filter((k) => !bad.has(k));
      for (const k of kept) { k.from.ch = k.from.role.ch; k.to.ch = k.to.role.ch; }
    }
    for (const k of kept) {
      if (k.from.role.ch !== "LR" && k.to.role.ch !== "LR") continue;
      const c = k.cable;
      k.cable = { ...c, from: k.from.role.ch === "LR" ? { ...c.from, ch: k.from.ch } : c.from,
        to: k.to.role.ch === "LR" ? { ...c.to, ch: k.to.ch } : c.to };
    }
    return kept;
  }

  /** What no cable drives now goes back to its control: the parameters' values, the gates' buttons. */
  release() {
    for (const [i, b] of this.slots) {
      if (b.kind !== "build") continue;
      for (const pid of Object.keys(b.cv).map(Number)) {
        if (this.cables.some((k) => k.to.b === i && k.to.role.signal === "cv" && k.to.role.pid === pid)) continue;
        delete b.cv[pid];
        b.p.Module._WEB_setParameter(pid, b.control[pid] ?? 0);
      }
      for (const key of Object.keys(b.gates)) {
        if (!this.cables.some((k) => k.to.key === key)) this.gate(b, key, null, false);
      }
    }
  }

  /** After every build has run: read each CV and gate cable's source, sum per input, and set the inputs for the
   * next block. */
  applyCables() {
    const ins = new Map();
    for (const k of this.cables) {
      if (k.midi || (k.audio && k.fromAudio)) continue;
      const rec = this.slots.get(k.from.b), r = k.from.role;
      let volts = 0;
      if (k.fromAudio) {
        // an audio out into a CV or gate in: the last sample of its block, over -1..1 at AUDIO_VOLTS
        const buf = OwlProcessor.outBuf(rec, k.from.ch);
        volts = buf ? M.min(1, M.max(-1, finite(buf[buf.length - 1]))) * AUDIO_VOLTS : 0;
      } else if (rec.empty) {
        // an empty device's CV or gate out (D212): its paired in's last block, the gate at the out's level
        const x = rec.thru[rec.pairs[k.from.jack]];
        volts = r.signal === "gate" ? (x ? r.vmax || 0 : 0) : r.signal === "cv" && x ? M.min(x, isFin(r.vmax) ? r.vmax : x) : 0;
      } else if (rec.kind === "lfo") volts = r.signal === "gate" ? (rec.high ? r.vmax : 0) : r.bipolar ? rec.value * LFO_VOLTS - LFO_VOLTS / 2 : outVolts(rec.value, r.vmax);
      else if (rec.kind === "sequencer") volts = r.signal === "gate" ? (rec.high ? r.vmax : 0) : r.signal === "cv" ? outVolts(rec.value, r.vmax) : 0;
      else if (r.signal === "gate") volts = r.bit !== null && (rec.p.Module._WEB_getButtons() & (1 << r.bit)) ? r.vmax || 0 : 0;
      else if (r.pid !== null) volts = outVolts(rec.p.Module._WEB_getParameter(r.pid), r.vmax);
      const high = volts > 0;
      if (high && !k.high) k.edges++;
      k.high = high;
      k.volts = volts;
      if (k.audio) { k.dc = M.min(1, M.max(-1, volts / AUDIO_VOLTS)); continue; }
      const e = ins.get(k.to.key) || { b: k.to.b, key: k.to.key, jack: k.to.jack, role: k.to.role, volts: 0, high: false };
      if (e.role.signal === "gate") {
        // a gate out is high at its level; any other source (CV, audio) through the Schmitt trigger of this cable
        if (r.signal === "gate") k.on = gateHigh(volts, e.role.vmax);
        else if (volts > GATE_HIGH) k.on = true;
        else if (volts < GATE_LOW) k.on = false;
        e.high = e.high || k.on;
      } else e.volts += volts;
      ins.set(k.to.key, e);
    }
    const sums = new Map(); // "<build>:<pid>" -> the CV fraction of every input jack on that parameter
    const thru = new Map(); // an empty device's slot -> {its in jack: volts (CV, limited to the input's range) or high (gate)}
    for (const e of ins.values()) {
      const b = this.slots.get(e.b), r = e.role;
      if (b.empty) {
        if (!thru.has(e.b)) thru.set(e.b, {});
        thru.get(e.b)[e.jack] = r.signal === "gate" ? e.high : M.min(M.max(finite(e.volts), 0), isFin(r.vmax) ? r.vmax : Infinity);
        continue;
      }
      // a sequencer's clock in (D208): read by its next step
      if (b.kind === "sequencer") { b.clockHigh = e.high; continue; }
      if (r.signal === "gate") { this.gate(b, e.key, r.presses, e.high); continue; }
      if (r.pid === null) continue;
      const f = cvFraction(e.volts, r.vmax, this.attenuation(b, e.key, r));
      const s = `${e.b}:${r.pid}`;
      sums.set(s, (sums.get(s) || 0) + f);
    }
    // what each empty device's ins carry, for its outs in the next block (an in without a cable carries nothing)
    for (const [s, b] of this.slots) if (b.empty) b.thru = thru.get(s) || {};
    for (const [s, f] of sums) {
      const [i, pid] = s.split(":").map(Number), b = this.slots.get(i);
      b.cv[pid] = f;
      b.p.Module._WEB_setParameter(pid, clamp01((b.control[pid] ?? 0) + f));
    }
  }

  /**
   * A `midi` message (D205): an event the keyboard in `slot` plays, a channel message (status 0x80..0xef, data bytes
   * 0..127; anything else is ignored). The keyboard keeps its held notes (for releaseMidi); the event goes on the
   * queue of every build one of its MIDI cables reaches, once per cable.
   */
  midi(slot, m) {
    const kb = this.slots.get(slot);
    if (!kb || kb.kind !== "keyboard") return;
    const st = m.status, d1 = m.d1 ?? 0, d2 = m.d2 ?? 0;
    const byte = (x) => Number.isInteger(x) && x >= 0 && x <= 127;
    if (!Number.isInteger(st) || st < 0x80 || st > 0xef || !byte(d1) || !byte(d2)) return;
    const kind = st & 0xf0, note = (st & 0x0f) * 128 + d1;
    // last-note priority (D216): a note on goes last in the held notes; the tone plays the last one held
    if (kind === 0x90 && d2 > 0) { kb.notes.delete(note); kb.notes.set(note, velocityGain(d2)); kb.top = note; kb.vel = velocityGain(d2); }
    else if (kind === 0x80 || kind === 0x90) {
      kb.notes.delete(note);
      let last = null;
      for (const k of kb.notes.keys()) last = k;
      if (last !== null) { kb.top = last; kb.vel = kb.notes.get(last); }
    } else if (kind === 0xe0) kb.bend = (((d2 << 7) | d1) - 8192) / 8192 * KB_BEND;
    this.sendMidi(slot, kb, st, d1, d2);
  }

  /**
   * One quantum of keyboard `kb`'s tones (D216) into its buffers out[0..2] (Saw, Sine, Square), when `heard` (an
   * audio cable takes one); else only its phase and ramp advance. The level ramps linearly to the held note's velocity gain (0..1, the
   * last note on's velocityGain; the last note held) while a note is held, to 0 when none is, over KB_RAMP seconds; at 0 every buffer is exactly 0.
   */
  tones(kb, n, heard) {
    const dt = M.min(0.5, kbHz(kb) / sampleRate), want = kb.notes.size ? kb.vel : 0, step = 1 / (KB_RAMP * sampleRate);
    if (!heard) {
      kb.ph = (kb.ph + dt * n) % 1;
      kb.env = want;
      return;
    }
    const [saw, sine, sq] = kb.out;
    let ph = kb.ph, env = kb.env;
    if (env === 0 && want === 0) { saw.fill(0); sine.fill(0); sq.fill(0); kb.ph = (ph + dt * n) % 1; return; }
    for (let i = 0; i < n; i++) {
      env = want > env ? M.min(want, env + step) : want < env ? M.max(want, env - step) : env;
      const g = env * KB_LEVEL, ph2 = ph < 0.5 ? ph + 0.5 : ph - 0.5;
      saw[i] = g * (2 * ph - 1 - blep(ph, dt));
      sine[i] = g * M.sin(2 * M.PI * ph);
      sq[i] = g * ((ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep(ph2, dt));
      ph += dt;
      if (ph >= 1) ph -= 1;
    }
    kb.ph = ph;
    kb.env = env;
  }

  /** An event of the MIDI module `rec` in `slot` (a keyboard, a sequencer) onto the queue of every build one of its
   * MIDI cables reaches, once per cable. */
  sendMidi(slot, rec, st, d1, d2) {
    rec.sent++;
    for (const k of this.cables) if (k.midi && k.from.b === slot) this.queueMidi(k.to.b, st, d1, d2);
  }

  /**
   * One quantum of the sequencer `b` in `slot` (D208): a step on its clock (bpm / 15 steps a second; its first step at
   * once), or, while a gate cable reaches its clock in, on each rising edge there; then its outs: the pitch the step's
   * note (held while the gate is low), the gate high for the first half of a gated step (clocked: while the clock in is
   * high), and on the MIDI out a note on as the gate goes high, its note off as it goes low.
   */
  sequence(slot, b, n) {
    const clocked = this.cables.some((k) => k.to.b === slot && k.to.role.signal === "gate");
    let next = false;
    if (clocked) {
      next = b.clockHigh && !b.clockWas;
      b.clockWas = b.clockHigh;
    } else {
      b.clockHigh = b.clockWas = false;
      if (b.step < 0) next = true;
      else {
        b.ph += b.bpm / 15 * n / sampleRate;
        if (b.ph >= 1) { b.ph -= M.floor(b.ph); next = true; }
      }
    }
    if (next) { b.step = (b.step + 1) % b.length; b.steps++; if (clocked) b.ph = 0; }
    const st = b.step < 0 ? 0 : b.step;
    const high = b.step >= 0 && b.on[st] && (clocked ? b.clockHigh : b.ph < 0.5);
    if (b.step >= 0) b.value = b.pitch[st] / 12 / LFO_VOLTS;
    // a new gated step ends the note before it
    if (high && (!b.high || next)) {
      this.seqNotesOff(slot, b);
      const note = SEQ_MIDI_BASE + b.pitch[st];
      b.notes.set(note, true);
      this.sendMidi(slot, b, 0x90, note, SEQ_VELOCITY);
    } else if (!high && b.high) this.seqNotesOff(slot, b);
    b.high = high;
    b.peak = [M.max(b.peak[0], b.value), M.max(b.peak[1], high ? 1 : 0)];
  }

  /** The sequencer's notes held end: a note off each on its MIDI out. */
  seqNotesOff(slot, b) {
    for (const note of b.notes.keys()) this.sendMidi(slot, b, 0x80, note, 0);
    b.notes.clear();
  }

  /** An event onto the queue of the build in slot `b` (none when it holds no build, or its queue is full). */
  queueMidi(b, st, d1, d2) {
    const r = this.slots.get(b);
    if (r && r.kind === "build" && r.midi.length < 3 * MIDI_QUEUE) r.midi.push(st, d1, d2);
  }

  /** A build's queued MIDI, in order, through WEB_processMidi (its USB cable 0: the port byte is the status's code
   * index, as the firmware's USB MIDI packets have it); a build from before WEB_processMidi takes none. */
  drainMidi(b) {
    const q = b.midi, f = b.p.Module._WEB_processMidi;
    if (typeof f === "function") for (let i = 0; i < q.length; i += 3) f(q[i] >> 4, q[i], q[i + 1], q[i + 2]);
    b.midiIn += q.length / 3;
    q.length = 0;
  }

  /** MIDI cables going (`gone`, the worklet's cable records): a note off, to each one's build, for every note its
   * keyboard holds. */
  releaseMidi(gone) {
    for (const k of gone) {
      const kb = k.midi ? this.slots.get(k.from.b) : null;
      if (!kb || (kb.kind !== "keyboard" && kb.kind !== "sequencer")) continue;
      for (const n of kb.notes.keys()) this.queueMidi(k.to.b, 0x80 | (n >> 7), n & 127, 0);
    }
  }

  /** An input's attenuation: the Witch's from its BA..BD parameter (else the firmware's default), the Lich's and
   * Modular's pots from the page's gains (D115: fully open until the page makes them live). */
  attenuation(b, key, r) {
    const a = r.atten;
    if (!a) return 1;
    if (a.pid !== undefined) return b.control[a.pid] ?? a.init;
    return this.gains[key] ?? a.pot ?? 1;
  }

  /** A gate input `key` of build `b` goes high or low: it presses its buttons, or lets go of those the page does
   * not hold. `b.gates[key]` holds the buttons of a high one; `b.pressed` counts the gate inputs on each button. */
  gate(b, key, presses, high) {
    const was = b.gates[key];
    if (!!was === high) return;
    const ids = high ? presses : was;
    if (high) {
      b.gates[key] = ids;
      b.presses[key] = (b.presses[key] || 0) + 1;
    } else delete b.gates[key];
    for (const id of ids) {
      const n = (b.pressed[id] || 0) + (high ? 1 : -1);
      if (n > 0) b.pressed[id] = n; else delete b.pressed[id];
      // a button already pressed (by another gate, or held on the page) is not pressed again; one still held stays
      if (high ? n === 1 && !(b.held & (1 << id)) : n <= 0 && !(b.held & (1 << id))) b.p.Module._WEB_setButton(id, high ? 1 : 0);
    }
  }
}

registerProcessor("owl-processor", OwlProcessor);
