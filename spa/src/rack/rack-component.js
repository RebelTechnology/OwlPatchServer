// owl-gen-patches web page: the rack as a component (docs/rack-library.md sections 5, 6 and 11, D191,
// D198-D200): createRack(host, options) draws a row of up to four devices between players and a speaker inside
// `host`, each device playing its own build in one rack worklet (owl-worklet.js: slots, audio, CV and gate cables,
// D126-D137), patched with cables; its patches come from the catalogue the page passes. It reads and writes nothing
// outside `host` and its options: no element by id, no address, no global, and the listeners it puts on the
// document and the window are removed by destroy(). web/rack.html's page script (rack.js) is its first user.
// The body of createRack is rack.js's former module body, not indented again.
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
import { DEVICES, deviceOf, renderDevice, format, focusOn, keyOf, POT_DEFAULT, valueOf, usbA, usbB, usbC, deco } from "./devices.js";
import { byId, idName, paramName } from "./names.js";
import { clamp, defaultOf, defaults, fromBuild, routeView, PALETTE, svgEl, jackRoles, jackName, buildSpec, cablePath, plug,
  arcPath, DOES, BITS, holdButton, valueControl } from "./patching.js";
import { cpu, setBudget, refusal, showCpu } from "./rack-cpu.js";
import { MAX_DEVICES, MAX_MODULES, validate, fileText, fromFile, FILE_MAX, LFO_HZ, PLAYER_DB, KEY_OCTAVE, KEY_VELOCITY,
  SEQ_STEPS, SEQ_NOTE, SEQ_BPM, SEQ_SEED, SEQ_LOOPS, seqLoop } from "./rack-state.js";
import { formatValue } from "./hash.js";
import { createSelector } from "./selector.js";
import { meterColour, meterBands } from "./meter.js";
import { withMappings, offersOn, OLED_DEVICES } from "./rack-mapping.js";

// the device menu's order, as on the patch page; a new rack's device is the first
// then the generic device (G6c, D209), laid out from its patch
export const DEVICE_ORDER = ["Modular", "Lich", "Genius", "Magus", "Witch", "Generic"];
/** An empty device's name: a device with no patch, its ins passed to its outs, until one is chosen. */
export const NO_PATCH = "No patch";
// its spec: no parameter, button or output, mapped on every device (so its panel, jacks and tables are a patch's);
// `ref` null in the state, `empty` marks it
const EMPTY = Object.freeze(Object.assign(withMappings({ model: NO_PATCH, parameters: [], buttons: [], outputs: [],
  description: "No patch: the device passes its ins to its outs (audio, and CV and gate where it has both) and costs no CPU. Choose a patch in its menu." },
Object.keys(DEVICES)), { ref: null, empty: true }));
const isEmpty = (s) => !!(s && s.spec && s.spec.empty);
// the patch menu's entry for the page's own choice (options.pickPatch, D214): no patch's name or ref starts with a space
const PICK = " pick";
// a screen patch's frames: the firmware's screen rate (OpenWare Source/device.h: SCREEN_LOOP_SLEEP_MS 40,
// 25 frames a second)
const SCREEN_MS = 40;
// at most four devices in the row 
// the gap between two panels, mm; the largest scale (CSS px per mm, about the patch page's panel)
const GAP = 4, MAX_MM = 5.6, MIN_MM = 1.6;
// zoom (docs/patching-multi.md, Scrolling and zoom): 100% is CSS millimetres (96 px per 25.4 mm), 200% twice that
const MM100 = 96 / 25.4;
// a header strip's distance above its panel, CSS px; the Add column's width, CSS px
const HEAD_GAP = 6;
// narrow screens (style.css's breakpoint): the panels stacked, at most two devices; the side lane of the cables
// between two panels, mm right of the widest panel, and the spacing of its wires
const NARROW = "(max-width: 860px)", NARROW_MAX = 2, LANE = 3, LANE_STEP = 1.6, LANES = 4;
// the hit radius of a jack: at least 12 CSS px (D119, WCAG 2.2 2.5.8) at every zoom, at least the socket's nut (mm)
const HIT_PX = 12.5, HIT_MM = 3.4;
// autoscroll while dragging a cable: the edge band of the row's view, CSS px, and the largest step per frame
const EDGE = 40, EDGE_STEP = 18;
// the signals the rack patches (audio, CV and gate patch to each other; MIDI to MIDI, D205)
const PATCHABLE = ["cv", "gate", "audio", "midi"];
const EURO_H = 128.5;

// The player and the speaker: the worklet's modules, drawn as 6HP panels of the page's own (30 x 128.5 mm),
// with the worklet's jacks (outL, outR; inL, inR)
const MODULES = {
  player: { title: "Player", w: 30, h: EURO_H, dir: "out",
    jacks: [{ id: "outL", name: "Out L", ch: 0, x: 8.5, y: 111 }, { id: "outR", name: "Out R", ch: 1, x: 21.5, y: 111 }] },
  speaker: { title: "Speaker", w: 30, h: EURO_H, dir: "in",
    jacks: [{ id: "inL", name: "In L", ch: 0, x: 8.5, y: 111 }, { id: "inR", name: "In R", ch: 1, x: 21.5, y: 111 }] },
  // the LFO: an out for each shape, sine, saw, triangle, square and random, each a CV of 0 to 10 V, in two rows of three
  // with its tap tempo button first (`tap`); its speed is the fader over its meters. `label` is what is printed over a jack.
  lfo: { title: "LFO", w: 30, h: EURO_H, dir: "out", tap: { x: 5.5, y: 104 },
    jacks: [{ id: "sine", name: "Sine", label: "SIN", signal: "cv", x: 15, y: 104 }, { id: "saw", name: "Saw", label: "SAW", signal: "cv", x: 24.5, y: 104 },
      { id: "triangle", name: "Triangle", label: "TRI", signal: "cv", x: 5.5, y: 119 }, { id: "square", name: "Square", label: "SQR", signal: "cv", x: 15, y: 119 },
      { id: "random", name: "Random", label: "RND", signal: "cv", x: 24.5, y: 119 }] },
  // the MIDI keyboard: two octaves and a top C, played with the mouse, touch or the computer's keys; one
  // MIDI out, a USB-C socket, carrying every note; its velocity in its header, octave buttons under its keys. 18HP. Its
  // tones: three mono audio outs, Saw, Sine and Square, one voice (last-note priority) the worklet plays from its notes,
  // then its CV out (the pitch of the note played, 1 V/octave) and its gate out (high while a key is held), then the MIDI
  // out in the jack row. The MIDI out is a USB-C socket (`usb`: devices.js usbC), centred on the jack's place.
  keyboard: { title: "Keyboard", w: 91.4, h: EURO_H, dir: "out",
    jacks: [{ id: "saw", name: "Saw", signal: "audio", x: 10, y: 111 }, { id: "sine", name: "Sine", signal: "audio", x: 22, y: 111 },
      { id: "square", name: "Square", signal: "audio", x: 34, y: 111 },
      { id: "cv", name: "CV", signal: "cv", x: 51, y: 111 }, { id: "gate", name: "Gate", signal: "gate", x: 63, y: 111 },
      { id: "midi", name: "MIDI", signal: "midi", x: 80, y: 111, usb: "C" }] },
  // the sequencer: 16 steps (a note and a gate each), edited on its panel; a clock in (a gate: one step a
  // rising edge), a pitch out (1 V/octave), a gate out and a MIDI out (a USB-C socket, like the keyboard's); its pattern in its
  // header, its speed (BPM) a slider on the panel under the steps. 20HP.
  sequencer: { title: "Sequencer", w: 101.6, h: EURO_H, dir: "out",
    jacks: [{ id: "clock", name: "Clock", signal: "gate", dir: "in", x: 14, y: 111 }, { id: "pitch", name: "Pitch", signal: "cv", x: 44, y: 111 },
      { id: "gate", name: "Gate", signal: "gate", x: 64, y: 111 }, { id: "midi", name: "MIDI", signal: "midi", x: 87.6, y: 111, usb: "C" }] },
};
// the sequencer's steps on its panel: 5.6 mm each, the note's bar from y 22 (its highest, SEQ_NOTE.max) to 72
// (0 V), the gate's box below it, the step's light under that
const SEQ_X0 = (101.6 - SEQ_STEPS * 5.6) / 2, SEQ_TOP = 22, SEQ_BOTTOM = 72, SEQ_GATE_Y = 75, SEQ_LED_Y = 85;
// the sequencer's speed slider on its panel: its track's left end and length, and its height (under the step lights), mm
const SPEED = { x: SEQ_X0, w: 101.6 - 2 * SEQ_X0, y: SEQ_LED_Y + 8 };
const SEQ_NAMES = { arp: "Arpeggio", scale: "Minor scale", bass: "Funk bass", octaves: "Octave pulse", acid: "Acid line", gates: "Clave", pulse: "Four on the floor", walk: "Random walk" };
// the velocities the keyboard's header menu offers
const KEY_VELOCITIES = [1, 16, 32, 48, 64, 80, 96, 100, 112, 127];
// the keyboard's keys: 25, C to C, the first at MIDI note 60 + 12 x its octave; the computer's keys by their
// place (KeyboardEvent.code, any layout), the tracker's two rows: Z to / the lower octave (S, D, G, H, J, L, ; its black
// keys), Q to I the upper (2, 3, 5, 6, 7)
const KEYS = 25, KEY_BASE = 60, WHITE = [0, 2, 4, 5, 7, 9, 11];
const KEY_CODES = { KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
  Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16,
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24 };
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
// the sequencer's MIDI notes: its note 0 (0 V) is C2, MIDI note 36 (D208, as the worklet's SEQ_MIDI_BASE)
const SEQ_MIDI_BASE = 36;
/** An LFO speed's slider position (0..1000, log) and back. */
const hzToPos = (hz) => Math.round(1000 * Math.log(hz / LFO_HZ.min) / Math.log(LFO_HZ.max / LFO_HZ.min));
const posToHz = (x) => Number((LFO_HZ.min * Math.pow(LFO_HZ.max / LFO_HZ.min, x / 1000)).toPrecision(3));
const hzLabel = (hz) => (hz < 1 ? `${hz.toFixed(2)} Hz` : `${Number(hz.toPrecision(3))} Hz`);

/** A catalogue ref's key (its JSON, the object keys sorted): the spec cache's and the menus' key. */
export function refKey(ref) {
  const norm = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : v);
  return JSON.stringify(norm(ref));
}

// the component's DOM: every element it looks up has a `data-part`; with `ids: true` (one rack on its page,
// web/rack.html) each also gets that name as its id, the ids rack.html had, for its tests and its style sheet
const PARTS_HTML = `
<div class="bar" data-part="bar">
  <button data-part="play" class="rack-play" type="button">Sound</button>
  <span class="add-box">
    <button data-part="addDevice" type="button" data-act="add" aria-label="Add a device to the row" aria-expanded="false">+ Add device</button>
    <span data-part="addMenu" class="add-menu" role="group" aria-label="Add to the row" hidden></span>
    <span data-part="addWhy" class="add-why" hidden></span>
  </span>
  <span data-part="tools" class="rack-tools"></span>
  <span data-part="rackCpu" class="rack-cpu" title="the rack's share of the audio thread (the sum of its devices'), and its limit; a device that would take it past the limit is refused">CPU - of 70%</span>
  <span data-part="status" class="status">press Sound to start the audio</span>
</div>
<p data-part="rackNote" class="note live rack-note" role="status" aria-live="polite"></p>
<div class="rack-main">
  <section class="rack-view" aria-label="The rack">
    <div data-part="rack" class="rack-row"></div>
  </section>
  <section class="rack-cables" data-part="cablesBox">
    <h2>Cables</h2>
    <table class="mapping cables">
      <thead><tr><th>From</th><th>To</th><th>Level</th><th>Colour</th><th><span class="sr">Remove</span></th></tr></thead>
      <tbody data-part="cables"></tbody>
    </table>
    <p data-part="cablesEmpty" class="note">No cables.</p>
    <p class="note">Every cable of the row. Drag from a jack to a lit jack of the same kind (audio, CV, gate,
      MIDI: a keyboard's or a sequencer's MIDI out to a device's USB socket; an output to an input) on any panel to patch a cable (near the row's edge it scrolls), drag a plug to another jack
      to move it or onto nothing to remove it. With the keyboard: Tab or the arrow keys to a jack (the arrows cross
      to the next panel), Enter picks it up, Enter on a lit jack patches them, Escape puts it back, Delete removes the
      jack's cables; on a touch screen tap one jack, then the other. Point at a cable and press Delete to remove it,
      or C to change its colour. On a narrow screen the panels stack (two devices at most) and
      a cable between them runs down the right side.</p>
  </section>
  <section class="info rack-info" data-part="info">
    <h2 data-part="modelName"></h2>
    <p data-part="modelDesc" class="desc"></p>
    <div data-part="legendBox" class="legend-box"></div>
    <table class="mapping">
      <thead><tr><th>Parameter</th><th>OwlProgram id</th><th>Control on this device</th><th>Value</th></tr></thead>
      <tbody data-part="mapping"></tbody>
    </table>
    <p data-part="offNote" class="note"></p>
    <div data-part="buttonsBox" hidden>
      <table class="mapping outputs">
        <thead><tr><th>Button input</th><th>OwlProgram id</th><th>Control on this device</th><th>State</th></tr></thead>
        <tbody data-part="buttons"></tbody>
      </table>
      <p data-part="buttonsNote" class="note"></p>
    </div>
    <div data-part="outputsBox" hidden>
      <table class="mapping outputs">
        <thead><tr><th>Output</th><th>OwlProgram id</th><th>Jack on this device</th><th>Value</th></tr></thead>
        <tbody data-part="outputs"></tbody>
      </table>
      <p data-part="audioNote" class="note"></p>
    </div>
    <p data-part="routeNote" class="note warn" hidden></p>
    <p data-part="deviceNote" class="note"></p>
    <p class="note">The legend and the tables are the focused device's (its header is highlighted): click its name,
      or any of its controls, to focus another. Every panel stays live. The speaker plays what is patched into it,
      after a 5 Hz DC blocker, the master volume and a soft clip above -2 dBFS.</p>
    <p class="note encoder-help">The Genius and Magus encoders: on the device, you assign an encoder's parameter by
      holding it down while you turn it, through the list on its screen. Here, a drag turns it, a short click chooses
      its next parameter (one a click), and <b>Shift</b> + drag scrolls through its parameters, up to the next, down
      to the one before, as holding and turning does.</p>
  </section>
</div>
<input type="file" data-part="file" accept="audio/*" hidden>`;

/**
 * The rack component (docs/rack-library.md section 6): draws the rack inside `host` and returns the rack, an
 * EventTarget with the methods below. Options: `catalogue` ({list, describe, code}, required), `workletUrl`,
 * `devices` (the Add menu's devices, in order), `costs` (rack-cost.json's content, or null), `limit` (the CPU limit),
 * `context` (an AudioContext to use), `parts` ({bar, cables, info}: false hides that pane), `media` (matchMedia), `now` (a clock in ms, for the LFO's tap tempo; default performance.now),
 * `ids` (give the parts their names as ids: one rack on the page). Events: `change` ({now}), `status` ({text,
 * bad}), `notice` ({text}), `focus` ({slot}), `cpu` ({share, limit}), `error` ({message}).
 */
export function createRack(host, options = {}) {
const catalogue = options.catalogue;
if (!catalogue || typeof catalogue.describe !== "function" || typeof catalogue.code !== "function") throw new Error("createRack: a catalogue with describe() and code() is needed");
const tapNow = options.now || (() => performance.now());
const media = options.media || ((q) => window.matchMedia(q));
const workletUrl = options.workletUrl || new URL("./owl-worklet.js", import.meta.url).href;
const clock = options.now || (() => performance.now());
const offered = (options.devices || DEVICE_ORDER).filter((d) => DEVICES[d]);
if (options.costs !== undefined && cpu.table === undefined) cpu.table = options.costs;
if (Number.isFinite(options.limit) && options.limit > 0) cpu.limit = options.limit;
const self = new EventTarget();
const emit = (type, detail) => self.dispatchEvent(new CustomEvent(type, { detail }));
// the listeners on the document and the window, removed by destroy()
const globals = [];
const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); globals.push([target, type, fn, opts]); };

// the DOM: the parts, by name, inside `host` only
const root = document.createElement("div");
root.className = "rack-component";
root.innerHTML = PARTS_HTML;
const parts = {};
for (const el of root.querySelectorAll("[data-part]")) { parts[el.dataset.part] = el; if (options.ids) el.id = el.dataset.part; }
parts.addDevice.setAttribute("aria-controls", parts.addMenu.id || "");
if (!options.ids) parts.addDevice.removeAttribute("aria-controls");
const shown = { bar: true, cables: true, info: true, ...(options.parts || {}) };
if (!shown.bar) parts.bar.hidden = true;
if (!shown.cables) parts.cablesBox.hidden = true;
host.appendChild(root);
const $ = (name) => parts[name] || null;

const rack = {
  // the patches: the catalogue's list ([{ref, name, description}]) and the specs described, by refKey
  list: [], specs: new Map(), lastRef: null,
  // the row, left to right: {slot, kind: "player" | "speaker" | "device", ...}; a slot id is never reused
  row: [], nextSlot: 0, focus: null,
  // the cables: {from: {build: slot, jack, ch?}, to: {build: slot, jack, ch?}, color, uid}; `ch` on a stereo end
  cables: [], uid: 0, nextColor: 0,
  // the worklet's answers (for the page and the tests): the last `order`, the last `cables`, the last meter
  order: null, cablesAnswer: null, meter: null, msgId: 0,
  ctx: null, node: null, playing: false, source: "bass", gain: -6, muted: false,
  inputNode: null, mic: null, fileEl: null, fileNode: null,
  // the row's drawing: its SVG (the panels as nested SVGs at their x, y in row mm, the cable layer last), the scale
  // (CSS px per mm), the zoom ("fit", "1", "2"), the narrow layout, the row's size and its lowest panel bottom (mm)
  svg: null, layer: null, mm: 3, zoom: "fit", narrow: false, size: { w: 0, h: 0 }, bottom: EURO_H, laneX: 0, hit: HIT_MM,
  // the screen patches' frames: the timer while playing, and the frames shown since the rack was made
  screen: { timer: 0, frames: 0 },
};
// the cable layer's state: a cable being dragged, a jack picked up (Enter or a tap), the pointed-at cable and jack
const cab = { drag: null, pick: null, hoverCable: -1, hoverJack: null, opacity: 0.85, scroll: 0 };

// ---------------------------------------------------------------- the patches (the catalogue, D200)

/** A spec as the rack keeps it: its mappings filled in for every device the rack offers, its ref kept. */
function keep(ref, spec) {
  const s = withMappings(spec, Object.keys(DEVICES));
  s.ref = ref;
  if (typeof s.model !== "string") s.model = typeof spec.name === "string" ? spec.name : refKey(ref);
  rack.specs.set(refKey(ref), s);
  return s;
}
const specOf = (ref) => rack.specs.get(refKey(ref)) || null;
/** Device slot `s`'s panel: its device's drawing, or the generic device's laid out from its patch (G6c, D209). */
const panelOf = (s) => deviceOf(s.device, s.model);
/** The ref of a patch named `name` in the state (the link's and the file's `patch`): the list's entry of that name,
 * else the catalogue's own (`refOf`), else {model: name}. */
function refOfName(name) {
  for (const s of rack.specs.values()) if (s.model === name) return s.ref;
  const e = rack.list.find((x) => x.name === name);
  if (e) return e.ref;
  return typeof catalogue.refOf === "function" ? catalogue.refOf(name) : { model: name };
}

/** Describe every ref not described yet (in parallel); a ref the catalogue cannot describe is left out (its device
 * then is too, with validate's note). Resolves when all are known. */
async function describeAll(refs) {
  const missing = refs.filter((r) => r && !specOf(r));
  await Promise.all(missing.map(async (r) => {
    try { keep(r, await catalogue.describe(r)); } catch (err) { emit("error", { message: `could not describe ${refKey(r)}: ${err.message || err}` }); }
  }));
}

/** Run `fn` once every ref in `refs` is described: at once (synchronously) when they all are, which a page whose
 * catalogue lists its specs relies on; the result as a Promise either way. */
function withSpecs(refs, fn) {
  if (refs.every((r) => !r || specOf(r))) {
    try { return Promise.resolve(fn()); } catch (err) { return Promise.reject(err); }
  }
  return describeAll(refs).then(fn);
}

// the catalogue's list, once: the patch menus' entries; a spec given in the list is kept without a describe()
rack.ready = (async () => {
  let list = [];
  try { list = typeof catalogue.list === "function" ? await catalogue.list() : []; } catch (err) { emit("error", { message: `no patch list: ${err.message || err}` }); }
  rack.list = (Array.isArray(list) ? list : []).filter((e) => e && e.ref !== undefined);
  for (const e of rack.list) {
    if (e.spec) keep(e.ref, e.spec);
    if (typeof e.name !== "string") e.name = e.spec && e.spec.model ? e.spec.model : refKey(e.ref);
  }
  rack.listed = true;
})();
/** Run `fn` once the list is read: at once when it is (so that a known patch loads synchronously, D200). */
const afterList = (fn) => (rack.listed ? fn() : rack.ready.then(fn));

const slotOf = (id) => rack.row.find((s) => s.slot === id) || null;
const devicesIn = () => rack.row.filter((s) => s.kind === "device");

/** The modules of `kind` in the row, left to right. */
const modulesOf = (kind) => rack.row.filter((s) => s.kind === kind);

/** A slot's name: the device's, with its number among the row's devices of its kind when there are several
 * ("Lich 2"); a module's title, numbered too when the row has several ("Player 2", D181). */
function slotName(s) {
  if (!s) return "a removed device";
  if (s.kind !== "device") { const same = modulesOf(s.kind); return same.length > 1 ? `${MODULES[s.kind].title} ${same.indexOf(s) + 1}` : MODULES[s.kind].title; }
  const same = devicesIn().filter((x) => x.device === s.device);
  return same.length > 1 ? `${DEVICES[s.device].title} ${same.indexOf(s) + 1}` : DEVICES[s.device].title;
}
const theName = (s) => (s && s.kind === "device" ? `the ${slotName(s)}` : s ? `the ${s.kind === "lfo" ? slotName(s) : slotName(s).toLowerCase()}` : "a removed device");
const KIND_NAME = { cv: "CV", gate: "gate", midi: "MIDI", audio: "audio" };

// ---------------------------------------------------------------- the slots

/** A route the spec has a build for ("faust", "gen": this repository's models), else its own (`route`, or none). */
const routeOf = (m, route) => ((route === "faust" || route === "gen") && m.files && m.files[route] ? route : m.route);

function newDevice(device, m, route = null) {
  const r = routeOf(m, route);
  const s = { slot: rack.nextSlot++, kind: "device", device, route: r, gains: {}, held: 0, buttons: 0, outValues: {},
    effective: {}, peak: [0, 0], loaded: null, loadId: 0, roles: {} };
  setModel(s, m, r);
  return s;
}

/** Show spec `m` played by `route` in slot `s`, with that route's defaults (as loading it on the device would). */
function setModel(s, m, route) {
  s.spec = m;
  s.route = routeOf(m, route);
  s.model = routeView(m, s.route);
  s.values = defaults(s.model);
  // the parameters whose spec has no `init`: their build's own values, which the first load's `ready` gives
  // (a library patch starts as on the device); a value set before then (a link's, a file's, a control's) is kept
  s.pending = new Set(s.model.parameters.filter(fromBuild).map((p) => p.pid));
  s.roles = jackRoles(s.device, s.model);
}

/** Slot `s`'s values to load with: all but those its build gives. */
function loadValues(s) {
  const v = {};
  for (const [pid, x] of Object.entries(s.values)) if (!s.pending.has(+pid)) v[pid] = x;
  return v;
}

/** The build's own values from its `ready` (`values`, by pid) for the parameters still waiting for them: each
 * one's value, and its default (its `init` on the slot's view, so that a reset and the state go back to it). */
function takeBuildValues(s, values) {
  for (const pid of s.pending) {
    const v = values ? values[pid] : undefined, p = s.model.parameters.find((q) => q.pid === pid);
    if (!p || !Number.isFinite(v)) continue;
    s.values[pid] = clamp(v);
    p.init = valueOf(p, clamp(v));
  }
  s.pending.clear();
}

function newModule(kind) {
  const M = MODULES[kind], roles = {};
  for (const j of M.jacks) roles[j.id] = { c: { ...j, kind: "jack", short: j.name }, id: j.id, signal: j.signal || "audio", dir: j.dir || M.dir, ch: j.ch, name: j.name, g: null };
  const s = { slot: rack.nextSlot++, kind, peak: [0, 0], roles, loaded: null, loadId: 0 };
  if (kind === "lfo") s.hz = LFO_HZ.init;
  // the keyboard: its octave shift and velocity; `down` the notes it holds, `by` what holds each key (a pointer
  // id, or "key:<code>" for the computer's keys)
  if (kind === "keyboard") { s.octave = KEY_OCTAVE.init; s.velocity = KEY_VELOCITY.init; s.down = new Map(); }
  if (kind === "player") { s.db = 0; s.source = "bass"; }
  // the sequencer: its loop and seed, BPM, length and its steps (the loop's at first); `sel` the step the keys
  // edit, `now` the step playing (from the meter)
  if (kind === "sequencer") {
    Object.assign(s, { loop: "arp", seed: SEQ_SEED.init, bpm: SEQ_BPM.init, length: 16, sel: 0, now: -1 }, seqLoop("arp"));
  }
  return s;
}

const roleOf = (end) => { const s = slotOf(end.build); return s ? s.roles[end.jack] : undefined; };
const sameEnd = (a, b) => a.build === b.build && a.jack === b.jack;
const patchable = (r) => !!r && PATCHABLE.includes(r.signal) && (r.dir === "in" || r.dir === "out");
const stereo = (r) => !!r && r.signal === "audio" && r.ch === "LR";
/** An end's channel: a mono audio jack's own, a stereo end's `ch` (null: not given). */
const endCh = (end) => { const r = roleOf(end); return !r ? null : stereo(r) ? (end.ch === 0 || end.ch === 1 ? end.ch : null) : r.ch; };

/** The audio ends of slot `s` on side `dir`, one per channel (0, 1): a mono jack, or the stereo jack with `ch`. */
function audioEnds(s, dir) {
  const rs = Object.values(s.roles).filter((r) => r.signal === "audio" && r.dir === dir), out = [];
  for (const ch of [0, 1]) {
    const mono = rs.find((r) => r.ch === ch), st = rs.find((r) => r.ch === "LR");
    if (mono) out.push({ build: s.slot, jack: mono.id });
    else if (st) out.push({ build: s.slot, jack: st.id, ch });
  }
  return out;
}

// ---------------------------------------------------------------- the cables' rules

/** The cables at a jack (either end), as indices. */
const cablesAt = (end) => rack.cables.map((k, i) => (sameEnd(k.from, end) || sameEnd(k.to, end) ? i : -1)).filter((i) => i >= 0);

/**
 * A cable between ends a and b (either order): {from, to} (output, input), or {why} it cannot be made. Audio, CV and
 * gate patch to each other (the worklet converts), MIDI only to MIDI; an output to an input, in any slots (D120 per slot). A stereo jack (the Witch's In and Out)
 * takes two cables, a channel each. `skip`: a cable not counted as there (the one being moved).
 */
function cableBetween(a, b, skip = -1) {
  const x = roleOf(a), y = roleOf(b);
  if (!x || !y) return { why: "no such jack" };
  if (sameEnd(a, b)) return { why: "the same jack" };
  for (const r of [x, y]) if (!patchable(r)) return { why: `${r.name} is ${r.signal === "midi" ? "a MIDI jack" : "not patchable"}` };
  const sig = (r) => (r.signal === "cv" ? "CV" : r.signal === "gate" ? "a gate" : r.signal === "midi" ? "MIDI" : "audio");
  if (!(x.signal === y.signal || (x.signal !== "midi" && y.signal !== "midi"))) return { why: `${sig(x)} to ${sig(y)}: MIDI patches only to MIDI` };
  if (x.dir === y.dir) return { why: `both are ${x.dir === "in" ? "inputs" : "outputs"}` };
  const [from, to] = x.dir === "out" ? [a, b] : [b, a];
  const others = rack.cables.filter((k, i) => i !== skip);
  const both = stereo(roleOf(from)) || stereo(roleOf(to));
  const same = others.filter((k) => sameEnd(k.from, from) && sameEnd(k.to, to)).length;
  if (same >= (both ? 2 : 1)) return { why: "they are already patched" };
  // a stereo end: a cable per channel, the one it names or a free one (as the worklet takes them, D133)
  const ends = { from: { build: from.build, jack: from.jack }, to: { build: to.build, jack: to.jack } };
  for (const [e, side] of [[from, "from"], [to, "to"]]) {
    if (!stereo(roleOf(e))) continue;
    const taken = others.filter((k) => sameEnd(k[side], e)).map((k) => k[side].ch);
    if (e.ch === 0 || e.ch === 1) {
      if (taken.includes(e.ch)) return { why: `${roleOf(e).name} has a cable on its ${e.ch ? "right" : "left"} channel` };
      ends[side].ch = e.ch;
    } else if (taken.length >= 2) return { why: `${roleOf(e).name} has a cable on each channel` };
  }
  return ends;
}

/** A stereo end's first free channel on its side (`side` "from" or "to"), else null. */
function freeCh(end, side, skip = -1) {
  const taken = rack.cables.filter((k, i) => i !== skip && sameEnd(k[side], end)).map((k) => k[side].ch);
  return [0, 1].find((c) => !taken.includes(c)) ?? null;
}

/** A new cable's ends with their channels: a stereo end takes the channel it names, else the first one free. */
function withCh(c, skip = -1) {
  const out = { from: { ...c.from }, to: { ...c.to } };
  for (const side of ["from", "to"]) {
    if (!stereo(roleOf(out[side]))) { delete out[side].ch; continue; }
    if (!(c[side].ch === 0 || c[side].ch === 1)) out[side].ch = freeCh(out[side], side, skip) ?? 0;
  }
  return out;
}

/** "In L/R (L)" for a stereo end with its channel, else the jack's name. */
function endName(end) {
  const r = roleOf(end);
  if (!r) return end.jack;
  return stereo(r) && (end.ch === 0 || end.ch === 1) ? `${r.name} (${end.ch ? "R" : "L"})` : r.name;
}
const endText = (end) => `${endName(end)} on ${theName(slotOf(end.build))}`;
const cableText = (k) => `${endText(k.from)} to ${endText(k.to)}`;

function addCable(c, text = true) {
  const k = { ...withCh(c), color: rack.nextColor++ % PALETTE.length, uid: ++rack.uid };
  rack.cables.push(k);
  if (text) cablesChanged(`Patched ${cableText(k)}.`);
  return k;
}

function removeCables(indices) {
  const gone = indices.map((i) => rack.cables[i]).filter(Boolean);
  rack.cables = rack.cables.filter((k) => !gone.includes(k));
  cab.hoverCable = -1;
  cablesChanged(gone.length ? `Removed ${gone.map((k) => cableText(k)).join("; ")}.` : null);
}

/** Slot `s` changed its model or route: drop the cables it can no longer make (a Magus port that changed direction),
 * with a notice; returns their texts. */
function validateSlot(s, text = cableText) {
  const gone = [], old = rack.cables;
  rack.cables = [];
  for (const k of old) {
    if (k.from.build !== s.slot && k.to.build !== s.slot) { rack.cables.push(k); continue; }
    const r = cableBetween(k.from, k.to);
    if (r.why || !sameEnd(r.from, k.from)) gone.push(`${text(k)} (${r.why || "its ends changed direction"})`);
    else rack.cables.push(k);
  }
  return gone;
}

/** The cables changed: draw them, list them, send them to the worklet. */
function cablesChanged(text) {
  renderCables();
  drawCableTable();
  sendCables();
  for (const s of devicesIn()) updateModArcs(s);
  changed();
  if (text) announce(text);
}

function announce(text) { const n = $("rackNote"); if (n) n.textContent = text; emit("notice", { text }); }

// ---------------------------------------------------------------- the row: add, remove, move

/** Add `device` after the last device: the speaker's cables from the previous device (or the player)
 * now feed the new device's ins, and its outs feed the speaker. Refused with a message when the row is full. */
/** Why `device` playing spec `pick` (null: the last patch chosen, else the list's first, else none: an empty device,
 * D212) cannot be added, or null. */
function addRefusal(device, pick) {
  if (!DEVICES[device]) return `No device "${device}".`;
  if (devicesIn().length >= MAX_DEVICES) return `The row is full: at most ${MAX_DEVICES} devices. Remove one to add the ${DEVICES[device].title}.`;
  if (media(NARROW).matches && devicesIn().length >= NARROW_MAX) {
    return `A narrow screen holds ${NARROW_MAX} devices (the panels stack under 860 px): widen the window to add the ${DEVICES[device].title}.`;
  }
  // the CPU estimate first: a refused device leaves the row as it was
  const m = pick || defaultPick(device) || EMPTY;
  // an empty device costs nothing: only the row's limits refuse it
  if (m.empty) return null;
  if (!offersOn(m, device)) return `${m.model} draws its own screen, which the ${DEVICES[device].title} has not (${OLED_DEVICES.join(" and ")} only): the ${DEVICES[device].title} was not added.`;
  const no = refusal(rack.row, rack.meter, { model: m.model, route: m.route });
  return no ? `${no}: the ${DEVICES[device].title} was not added.` : null;
}

/** The patch an Add of `device` plays when none is given: the last chosen, else the list's first, that `device` may
 * play (a screen patch on the OLED devices only, D202); null when there is none. */
function defaultPick(device) {
  const last = rack.lastRef && specOf(rack.lastRef);
  if (last && offersOn(last, device)) return last;
  for (const e of rack.list) { const m = specOf(e.ref); if (m && offersOn(m, device)) return m; }
  return null;
}

function addDevice(device, pick = null, values = null) {
  const why = addRefusal(device, pick);
  if (why) { announce(why); return null; }
  pick = pick || defaultPick(device) || EMPTY;
  const s = newDevice(device, pick);
  if (values) for (const [k, v] of Object.entries(values)) {
    const q = s.model.parameters.find((y) => y.id === k || String(y.pid) === k);
    if (q && Number.isFinite(v)) { s.values[q.pid] = clamp(v); s.pending.delete(q.pid); }
  }
  const spk = rack.row.find((x) => x.kind === "speaker");
  const at = spk ? rack.row.indexOf(spk) : rack.row.length;
  const prev = [...rack.row.slice(0, at)].reverse().find((x) => x.kind === "device") || rack.row.find((x) => x.kind === "player") || null;
  rack.row.splice(at, 0, s);
  const notes = [];
  if (spk) {
    const ins = audioEnds(s, "in");
    for (const k of rack.cables) {
      if (k.to.build !== spk.slot || !prev || k.from.build !== prev.slot || roleOf(k.from).signal !== "audio") continue;
      const to = ins[endCh(k.to) ?? 0];
      if (to) { k.to = { ...to }; notes.push(cableText(k)); }
    }
    rack.cables = rack.cables.filter((k) => k.to.build !== spk.slot || !prev || k.from.build !== prev.slot);
    const outs = audioEnds(s, "out"), spIns = audioEnds(spk, "in");
    outs.forEach((o, i) => { if (spIns[i] && !cableBetween(o, spIns[i]).why) notes.push(cableText(addCable({ from: o, to: spIns[i] }, false))); });
  }
  rack.focus = s.slot;
  rowChanged();
  load(s);
  const what = isEmpty(s) ? "with no patch (its ins pass to its outs; choose a patch in its menu)" : `playing ${s.model.model}`;
  announce(`Added ${theName(s)} ${what}${notes.length ? `; cables: ${notes.join("; ")}` : ", with no cables"}.`);
  return s;
}

/** Add a player (after the players, at the left end) or the speaker (at the right end), the first of them patched to
 * the nearest device; or an LFO (after the players and LFOs), unpatched; or a keyboard (after the players, LFOs
 * and keyboards), its MIDI out patched to the first free USB socket (keyboardUsb); or a sequencer (after them all), unpatched. Up to MAX_MODULES players, LFOs,
 * keyboards and sequencers, one speaker. */
function addModule(kind) {
  const same = modulesOf(kind);
  if (kind === "speaker" ? same.length : same.length >= MAX_MODULES) return null;
  const s = newModule(kind);
  if (kind === "speaker") rack.row.push(s);
  else {
    // after the last player (a player), the last player or LFO (an LFO), or the last of them or keyboard (a keyboard)
    const before = { player: ["player"], lfo: ["player", "lfo"], keyboard: ["player", "lfo", "keyboard"], sequencer: ["player", "lfo", "keyboard", "sequencer"] }[kind];
    let at = 0;
    rack.row.forEach((x, i) => { if (before.includes(x.kind)) at = i + 1; });
    rack.row.splice(at, 0, s);
  }
  const devs = devicesIn(), near = kind === "lfo" || kind === "keyboard" || kind === "sequencer" || same.length ? null : kind === "player" ? devs[0] : devs[devs.length - 1];
  const notes = [];
  if (near) {
    const pairs = kind === "player" ? [audioEnds(s, "out"), audioEnds(near, "in")] : [audioEnds(near, "out"), audioEnds(s, "in")];
    pairs[0].forEach((o, i) => { if (pairs[1][i] && !cableBetween(o, pairs[1][i]).why) notes.push(cableText(addCable({ from: o, to: pairs[1][i] }, false))); });
  }
  if (kind === "keyboard") { const c = keyboardUsb(s); if (c) notes.push(cableText(addCable(c, false))); }
  rowChanged();
  load(s);
  announce(`Added ${theName(s)}${notes.length ? `; cables: ${notes.join("; ")}` : ""}.`);
  return s;
}

/**
 * The cable a keyboard `kb` just added takes: from its MIDI out to the first free USB socket of the row's
 * devices, in row order (on each device its USB A, a host socket, before its USB B; a socket with any cable at it is
 * taken), through the rules a drag's cable takes; null when no device has one free. Only an Add: a restored rack or
 * link keeps its own cables.
 */
function keyboardUsb(kb) {
  const from = { build: kb.slot, jack: "midi" };
  for (const d of devicesIn()) {
    const usb = Object.values(d.roles).filter((r) => r.signal === "midi" && r.dir === "in" && r.c && r.c.usb).sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const r of usb) {
      const to = { build: d.slot, jack: r.id };
      if (cablesAt(to).length) continue;
      const c = cableBetween(from, to);
      if (!c.why) return c;
    }
  }
  return null;
}

/**
 * Remove slot `s`: its cables go, with a notice naming them (as D120's), its build is unloaded and the others keep
 * playing. Its audio neighbours are joined again: every audio cable into it is joined to every audio cable
 * out of it on the same channel, so that removing an effect from a chain keeps the chain playing.
 */
function removeSlot(s) {
  const mine = rack.cables.filter((k) => k.from.build === s.slot || k.to.build === s.slot);
  const isAudio = (k) => (roleOf(k.from) || {}).signal === "audio" && (roleOf(k.to) || {}).signal === "audio";
  const ins = mine.filter((k) => isAudio(k) && k.to.build === s.slot && k.from.build !== s.slot);
  const outs = mine.filter((k) => isAudio(k) && k.from.build === s.slot && k.to.build !== s.slot);
  const joins = [];
  for (const i of ins) for (const o of outs) if (endCh(i.to) === endCh(o.from)) joins.push({ from: { ...i.from }, to: { ...o.to } });
  const texts = mine.map((k) => cableText(k)), name = theName(s);
  rack.cables = rack.cables.filter((k) => !mine.includes(k));
  const idx = rack.row.indexOf(s);
  rack.row.splice(idx, 1);
  const joined = [];
  for (const j of joins) {
    if (cableBetween(j.from, j.to).why) continue;
    joined.push(cableText(addCable(j, false)));
  }
  // the focus goes to the device that took its place, else the one before it
  if (rack.focus === s.slot) { const d = rack.row.slice(idx).find((x) => x.kind === "device") || devicesIn().pop(); rack.focus = d ? d.slot : null; }
  if (s.legend) s.legend.remove();
  s.removed = true;
  post({ type: "unload", id: ++rack.msgId, slot: s.slot });
  rowChanged();
  announce(`Removed ${name}${texts.length ? ` and ${texts.length > 1 ? `its ${texts.length} cables` : "its cable"}: ${texts.join("; ")}` : ""}`
    + `${joined.length ? `. Joined in its place: ${joined.join("; ")}` : ""}.${devicesIn().length ? "" : " The row has no device: add one."}`);
}

/** The worklet's watchdog unloaded a build (`overload`, D149): its device leaves the row as a removal does (its
 * cables dropped, its neighbours joined, D143), with the worklet's reason first in the notice. */
function overloaded(m) {
  rack.overloads = (rack.overloads || 0) + 1;
  const s = slotOf(m.slot);
  if (!s || s.kind !== "device") { announce(`${m.message}.`); return; }
  removeSlot(s);
  announce(`${m.message}. ${$("rackNote").textContent}`);
}

/** Move device `s` one place left (-1) or right (+1) among the devices; its build, values and cables stay. */
function moveSlot(s, dir) {
  const devs = devicesIn(), i = devs.indexOf(s), other = devs[i + dir];
  if (!other) return;
  const a = rack.row.indexOf(s), b = rack.row.indexOf(other);
  rack.row[a] = other; rack.row[b] = s;
  rowChanged();
  announce(`Moved ${theName(s)} ${dir < 0 ? "left" : "right"}: ${devicesIn().map((x) => slotName(x)).join(", ")}.`);
}

/** The row changed: draw it again, tell the worklet its order and the cables. */
function rowChanged() {
  drawRow();
  post({ type: "order", id: ++rack.msgId, slots: rack.row.map((s) => s.slot) });
  cablesChanged(null);
}

// ---------------------------------------------------------------- drawing the row

/** The scale, CSS px per mm (docs/patching-multi.md, Scrolling and zoom): the row fits the page's width (side by
 * side: and the panels to 80% of the window's height; stacked: the widest panel and the side lane), at most
 * MAX_MM. The page has no zoom of its own: a pinch or the browser's zoom scales it. */
function scaleFor(narrow) {
  const view = $("rack").parentElement;
  const avail = Math.max(200, (view.clientWidth || 1000) - 8);
  if (narrow) {
    const w = Math.max(30, ...rack.row.map((s) => panelSize(s).w)) + LANE + LANE_STEP * LANES;
    return Math.max(MIN_MM, Math.min(MAX_MM, avail / w));
  }
  const mm = rack.row.reduce((t, s) => t + panelSize(s).w, 0) + GAP * rack.row.length;
  return Math.max(MIN_MM, Math.min(MAX_MM, avail / Math.max(mm, 1), (window.innerHeight * 0.8) / EURO_H));
}

const panelSize = (s) => (s.kind === "device" ? { w: panelOf(s).w, h: panelOf(s).h } : { w: MODULES[s.kind].w, h: MODULES[s.kind].h });

/**
 * Lay the row out at the scale: each panel's place in row mm (s.x, s.y), its header strip above it (HTML, as wide as
 * its panel), the row SVG's size, the Add column; then the hit radius and the cables. Side by side, the panels are
 * top-aligned 4 mm apart under the tallest header (devices of different heights have their tops, and their
 * top drawers, on one line); on a narrow screen they are stacked at the page's width, each
 * under its header, with a lane on the right for the cables between two panels.
 */
function layoutRow() {
  const host = $("rack"), svg = rack.svg;
  if (!svg) return;
  rack.narrow = media(NARROW).matches;
  host.classList.toggle("narrow", rack.narrow);
  const k = scaleFor(rack.narrow);
  rack.mm = k;
  host.style.setProperty("--mm", k.toFixed(3));
  for (const s of rack.row) s.col.style.setProperty("--pw", `${(panelSize(s).w * k).toFixed(1)}px`);
  const hh = rack.row.map((s) => s.col.offsetHeight);
  let w = 0, h = 0;
  if (!rack.narrow) {
    const top = (Math.max(0, ...hh) + HEAD_GAP) / k, tall = Math.max(0, ...rack.row.map((s) => panelSize(s).h));
    let x = 0;
    rack.row.forEach((s, i) => {
      const p = panelSize(s);
      s.x = x; s.y = top;
      s.col.style.left = `${(s.x * k).toFixed(1)}px`;
      s.col.style.top = `${(s.y * k - hh[i] - HEAD_GAP).toFixed(1)}px`;
      x += p.w + GAP;
    });
    w = Math.max(0, x - GAP); h = top + tall + 1;
    rack.bottom = top + tall; rack.laneX = w;
    host.style.width = `${Math.ceil(w * k + 4)}px`;
    host.style.height = `${Math.ceil(h * k)}px`;
  } else {
    let y = 0;
    rack.row.forEach((s, i) => {
      s.col.style.left = "0px"; s.col.style.top = `${(y * k).toFixed(1)}px`;
      y += (hh[i] + HEAD_GAP) / k;
      s.x = 0; s.y = y;
      y += panelSize(s).h + GAP;
    });
    w = Math.max(30, ...rack.row.map((s) => panelSize(s).w));
    rack.laneX = w + LANE;
    w = rack.laneX + LANE_STEP * LANES;
    h = Math.max(1, y);
    rack.bottom = h;
    host.style.width = `${Math.ceil(w * k)}px`;
    host.style.height = `${Math.ceil(y * k + 4)}px`;
  }
  rack.size = { w, h };
  svg.setAttribute("viewBox", `0 0 ${w.toFixed(2)} ${h.toFixed(2)}`);
  svg.setAttribute("width", (w * k).toFixed(1));
  svg.setAttribute("height", (h * k).toFixed(1));
  for (const s of rack.row) {
    const p = panelSize(s);
    for (const [a, v] of [["x", s.x], ["y", s.y], ["width", p.w], ["height", p.h]]) {
      s.svg.setAttribute(a, v.toFixed(2));
      // the page's `svg.panel` rule sizes a lone panel: here a nested SVG takes its size in row mm (user units)
      if (a === "width" || a === "height") s.svg.style[a] = `${v.toFixed(2)}px`;
    }
  }
  hitRadius();
  renderCables();
}

function drawRow() {
  const host = $("rack");
  // the focus, to put back on the same control of the same slot after the redraw (a move by the keyboard)
  const act = document.activeElement, col = act && act.closest ? act.closest(".rack-col") : null;
  const keep = col && act.dataset.act ? { slot: +col.dataset.slot, act: act.dataset.act } : null;
  host.textContent = "";
  // the row: one SVG whose children are the panels (nested SVGs at their places, row mm) and, last, the cable layer
  //; the header strips are HTML over it, the Add column at its end
  const svg = svgEl("svg", { class: "rack-svg", ...(options.ids ? { id: "rackSvg" } : {}), role: "group", "aria-label": "The row's panels" }, host);
  rack.svg = svg;
  const heads = document.createElement("div");
  heads.className = "rack-heads";
  host.appendChild(heads);
  for (const s of rack.row) {
    const c = document.createElement("div");
    c.className = "rack-col" + (s.kind === "device" && s.slot === rack.focus ? " focused" : "");
    c.dataset.slot = s.slot;
    c.dataset.kind = s.kind;
    heads.appendChild(c);
    s.col = c;
    c.appendChild(header(s));
    // the panel is drawn in the page (its text measured there), then moved into the row's SVG
    const ph = document.createElement("div");
    ph.className = "panel-host";
    host.appendChild(ph);
    if (s.kind === "device") drawDevice(s, ph); else drawModule(s, ph);
    s.svg.classList.add("rack-panel");
    s.svg.dataset.slot = s.slot;
    s.svg.dataset.kind = s.kind;
    s.svg.style.maxWidth = "none";
    svg.appendChild(s.svg);
    ph.remove();
    attachJacks(s);
    // every device's controls drawn at their values now, not only the focused one's (the knobs of the others had
    // no value arc and no tooltip until they were touched)
    if (s.kind === "device" && s.panel) s.panel.update(s.values, s.buttons | s.held, s.gated);
    // focusin on the header only: Chrome makes an SVG element with a focus listener focusable, so a click on a
    // panel focused it and drew its focus ring round the panel; the panels' focus is the
    // document's focusin below
    c.addEventListener("focusin", () => { if (s.kind === "device" && rack.focus !== s.slot) setFocus(s); });
    for (const el of [c, s.svg]) el.addEventListener("pointerdown", () => { if (s.kind === "device" && rack.focus !== s.slot) setFocus(s); });
  }
  rack.layer = svgEl("g", { class: "cable-layer", "aria-hidden": "true" }, svg);
  fillAddMenu();
  layoutRow();
  if (rack.playing && rack.meter) showMeters(rack.meter.peak);
  drawInfo();
  drawCableTable();
  if (keep) {
    const c2 = host.querySelector(`.rack-col[data-slot="${keep.slot}"]`);
    let el = c2 && c2.querySelector(`[data-act="${keep.act}"]`);
    if (el && el.disabled) el = c2.querySelector(`[data-act="${keep.act === "left" ? "right" : "left"}"]`);
    if (el && !el.disabled) el.focus(); else if (c2) c2.querySelector(".head-name").focus();
  }
}

function button(text, label, act, onclick) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = text; b.dataset.act = act;
  b.setAttribute("aria-label", label); b.title = label;
  b.onclick = onclick;
  return b;
}

// a header's three rows, CSS px high: the title and the remove button, the picker, the meter. Every header has the three
// at these heights, so the headers are as tall as each other and the panels under them line up.
const HEAD_ROWS = [24, 26, 16];

/**
 * A slot's header strip, three rows of one height in every slot: its title (the device's menu of devices; focuses it)
 * with the move buttons (a device's) and remove; the picker (a device's patch, the player's source, the keyboard's velocity,
 * the sequencer's pattern; none for the speaker and the LFO); the meter.
 */
function header(s) {
  const h = document.createElement("div");
  h.className = "rack-head";
  const name = slotName(s);
  h.setAttribute("role", "group");
  h.setAttribute("aria-label", name);
  const rows = HEAD_ROWS.map((px, i) => {
    const r = document.createElement("div");
    r.className = `head-row head-row-${i + 1}`;
    r.dataset.row = String(i + 1);
    r.style.height = `${px}px`;
    h.appendChild(r);
    return r;
  });
  const [top, pick, meter] = rows;
  top.classList.add("head-top");
  s.selectors = [];
  const nb = button(name, s.kind === "device" ? `${name}: choose another device` : name, "name", () => { setFocus(s); if (s.kind === "device") toggleDeviceMenu(s); });
  nb.className = "head-name";
  if (s.kind === "device") { nb.setAttribute("aria-pressed", String(s.slot === rack.focus)); nb.setAttribute("aria-haspopup", "menu"); nb.setAttribute("aria-expanded", "false"); }
  top.appendChild(nb);
  s.nameBtn = nb;
  if (s.kind === "device") {
    const devs = devicesIn(), i = devs.indexOf(s);
    const l = button("◀", `Move ${name} left`, "left", () => moveSlot(s, -1)), r = button("▶", `Move ${name} right`, "right", () => moveSlot(s, 1));
    l.disabled = i <= 0; r.disabled = i >= devs.length - 1;
    top.append(l, r);
  }
  top.appendChild(button("×", `Remove ${name}`, "remove", () => removeSlot(s)));
  if (s.kind === "device") top.appendChild(deviceMenu(s));
  if (s.kind === "device") {
    const sel = createSelector({ titleClass: "head-pick", menuClass: "head-menu", act: "patch", label: `Patch on ${name}` });
    // the catalogue's list, keyed by ref, then the patches the rack has described that it does not list (a
    // library rack's patches added from its search, D214), so that a slot may take any patch of the row; the slot's
    // own is always among them
    const inList = new Set(rack.list.map((e) => refKey(e.ref)));
    const extra = [...rack.specs.values()].filter((m) => !m.empty && !inList.has(refKey(m.ref))).map((m) => ({ ref: m.ref, name: m.model }));
    if (!isEmpty(s) && !inList.has(refKey(s.spec.ref)) && !extra.some((e) => refKey(e.ref) === refKey(s.spec.ref))) extra.push({ ref: s.spec.ref, name: s.spec.model });
    const listed = [...rack.list, ...extra];
    // a screen patch only on the Genius and the Magus, in its own group after the others, as on the patch page
    const screenOf = (e) => { const m = specOf(e.ref); return !!(m && m.screen); };
    const entries = listed.filter((e) => !screenOf(e) || offersOn(specOf(e.ref), s.device));
    // an item's value: the patch's name when the names are unique (this page's models, as before), else its ref
    const unique = new Set(entries.map((e) => e.name)).size === entries.length;
    const valueOf = (e) => (unique ? e.name : refKey(e.ref));
    // first, no patch: the device empty, its ins passed to its outs (value "": no patch's name or ref)
    const items = [{ value: "", label: NO_PATCH, title: "no patch: the device passes its ins to its outs" }];
    for (const e of entries) if (!screenOf(e)) items.push({ value: valueOf(e), label: e.name });
    for (const e of entries.filter(screenOf)) {
      items.push({ value: valueOf(e), label: e.name, group: `Screen patches (${OLED_DEVICES.join(", ")})`,
        title: `a C++ patch that draws its own OLED: on the ${OLED_DEVICES.join(" and the ")}` });
    }
    // last, the page's own way to choose one (options.pickPatch, D214: the library's search on its Rack page)
    if (typeof options.pickPatch === "function") items.push({ value: PICK, label: options.pickPatchText || "Other patch\u2026", title: "choose another patch for this device" });
    sel.setItems(items);
    const mine = isEmpty(s) ? "" : valueOf(entries.find((e) => refKey(e.ref) === refKey(s.spec.ref)));
    sel.value = mine;
    sel.onChange = (value) => {
      sel.value = mine;
      if (value === PICK) { options.pickPatch({ slot: s.slot, name: slotName(s), device: s.device }); return; }
      if (value === "") { if (!isEmpty(s)) setPatch(s, null); return; }
      const e = entries.find((x) => valueOf(x) === value);
      if (!e) return;
      // a spec not described yet: the menu shows the old one until it is (and the load is refused or done)
      setPatch(s, e.ref).catch((err) => status(`could not load ${e.name}: ${err.message || err}`, true));
    };
    pick.appendChild(sel.el);
    s.selectors.push(sel);
  } else if (s.kind === "player") {
    // the page's input loops (the patch page's source menu, on the player)
    const sel = createSelector({ titleClass: "head-pick", menuClass: "head-menu", act: "source", label: `The source of ${theName(s)}` });
    sel.setItems([["bass", "Bass loop"], ["drums", "Drum loop"], ["ramp", "Phase ramp 0..1"], ["clock", "Clock 4 Hz on input 1"],
      ["sine", "Sine 220 Hz"], ["noise", "Noise"], ["mic", "Microphone"], ["file", "Audio file..."]].map(([value, label]) => ({ value, label })));
    sel.value = s.source;
    sel.onChange = (v) => setSource(s, v);
    pick.appendChild(sel.el);
    s.selectors.push(sel);
  } else if (s.kind === "keyboard") {
    // the keyboard's velocity
    const sel = createSelector({ titleClass: "head-pick", menuClass: "head-menu", act: "velocity", label: "The keyboard's velocity",
      title: `the notes' velocity, ${KEY_VELOCITY.min} to ${KEY_VELOCITY.max} (the octave buttons under its keys, and the left and right arrows with its keys focused, shift the octave)` });
    s.velocitySel = sel;
    fillVelocity(s);
    sel.onChange = (v) => { s.velocity = +v; changed(false); };
    pick.appendChild(sel.el);
    s.selectors.push(sel);
  } else if (s.kind === "sequencer") {
    seqPicker(s, pick);
  }
  // the slot's peaks (a build's outs, the player's outs, the speaker's ins; the LFO's sine and saw), from the meter
  const m = document.createElement("span");
  m.className = "head-meter";
  m.title = s.kind === "sequencer" ? "its pitch, 0 to 10 V, and its gate" : s.kind === "keyboard" ? "the level of its audio outputs, -60..0 dBFS"
    : s.kind === "lfo" ? "the LFO's sine and saw outs, 0 to 10 V" : "peak, -60..0 dBFS";
  s.meters = [0, 1].map(() => { const o = document.createElement("span"), i = document.createElement("span"); o.className = "meter"; o.appendChild(i); m.appendChild(o); return i; });
  meter.appendChild(m);
  return h;
}

/** The keyboard's velocity menu filled: a few steps from soft to full, and the keyboard's own velocity when it is none of them
 * (a link or file may hold any of 1 to 127). */
function fillVelocity(s) {
  const sel = s.velocitySel;
  if (!sel) return;
  const steps = [...new Set([...KEY_VELOCITIES, s.velocity])].sort((a, b) => a - b);
  sel.setItems(steps.map((v) => ({ value: String(v), label: `Velocity ${v}` })));
  sel.value = String(s.velocity);
}

/** The device menu: the slot becomes another device in place, its patch, values and the cables its jacks still have
 * kept (setDevice); a device the patch cannot play on (a screen patch, D202) is listed, disabled. Opened by the title. */
function deviceMenu(s) {
  const menu = document.createElement("div");
  menu.className = "head-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `Device of ${slotName(s)}`);
  for (const d of offered) {
    const no = d === s.device ? null : deviceRefusal(s, d);
    const b = button(DEVICES[d].title, `${DEVICES[d].title}${no ? `: ${no}` : d === s.device ? " (this device)" : ""}`, `device-${d}`, () => { closeDeviceMenus(); setDevice(s, d); });
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(d === s.device));
    if (d === s.device) b.classList.add("current");
    if (no) b.disabled = true;
    menu.appendChild(b);
  }
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closeDeviceMenus(); if (s.nameBtn) s.nameBtn.focus(); } });
  s.menu = menu;
  return menu;
}

/** Open or close slot `s`'s device menu (the others close). */
function toggleDeviceMenu(s) {
  const open = !!s.menu && s.menu.hidden;
  closeDeviceMenus();
  if (!s.menu || !open) return;
  s.menu.hidden = false;
  s.nameBtn.setAttribute("aria-expanded", "true");
  const first = s.menu.querySelector("button:not(:disabled)");
  if (first && first.focus) first.focus();
}

/** Close every device menu, and every picker's but with `devicesOnly`. */
function closeDeviceMenus(devicesOnly = false) {
  for (const x of rack.row) {
    if (!devicesOnly) for (const sel of x.selectors || []) sel.close();
    if (x.menu) x.menu.hidden = true;
    if (x.nameBtn) x.nameBtn.setAttribute("aria-expanded", "false");
  }
}

/** "+ Add device" in the bar opens its menu: the devices, then the modules the row lacks. */
function openAddMenu(open) {
  const menu = $("addMenu");
  menu.hidden = !open;
  $("addDevice").setAttribute("aria-expanded", String(open));
  if (open) { const b = menu.querySelector("button:not(:disabled)"); if (b) b.focus(); }
}

/** The Add menu's entries, made again with the row: every device, then the modules the row has not. */
function fillAddMenu() {
  const menu = $("addMenu"), open = $("addDevice");
  menu.textContent = "";
  for (const d of offered) {
    menu.appendChild(button(DEVICES[d].title, `Add the ${DEVICES[d].title}`, `add-${d}`, () => { openAddMenu(false); addDevice(d); }));
  }
  // the modules at the bottom: always listed; the speaker disabled while the row has it, a player or an
  // LFO once the row has MAX_MODULES of them
  const sep = document.createElement("span"); sep.className = "add-sep"; menu.appendChild(sep);
  for (const kind of ["player", "speaker", "lfo", "keyboard", "sequencer"]) {
    const n = modulesOf(kind).length, t = MODULES[kind].title, full = kind === "speaker" ? n > 0 : n >= MAX_MODULES;
    const b = button(t, full ? `${t}: the row has ${kind === "speaker" ? "one" : `${MAX_MODULES}`}` : `Add a ${t}`, `add-${kind}`, () => { openAddMenu(false); addModule(kind); });
    b.disabled = full;
    if (full) b.title = kind === "speaker" ? "the row has the speaker (one)" : `the row has ${MAX_MODULES} ${{ lfo: "LFOs", keyboard: "keyboards", sequencer: "sequencers" }[kind] || "players"}, the most`;
    menu.appendChild(b);
  }
  // on a narrow screen the Add button says why it adds no more
  const why = $("addWhy"), full = media(NARROW).matches && devicesIn().length >= NARROW_MAX;
  why.hidden = !full;
  why.textContent = full ? `${NARROW_MAX} devices fit a narrow screen: widen the window to add more.` : "";
  if (full && why.id) open.setAttribute("aria-describedby", why.id); else open.removeAttribute("aria-describedby");
}

function drawDevice(s, host) {
  s.panel = renderDevice(host, s.device, s.model, {
    values: () => s.values,
    outs: () => s.outValues,
    set: (p, v) => setParam(s, p, v),
    button: (ids, down) => press(s, ids, down),
    touched: () => updateSlot(s),
    // the OLED's title and names: what the slot's loaded build registered, else the model's for its route
    route: () => s.route,
    registered: () => (s.loaded && s.loaded.model === s.model.model && s.loaded.route === s.route ? s.loaded : null),
    // the OLED's bars: a CV-driven parameter's in-fill follows its effective value
    cv: () => cvValues(s),
    hover: (key) => { if (rack.focus === s.slot) for (const tr of [...$("mapping").children, ...$("outputs").children]) tr.classList.toggle("hl", key !== null && tr.dataset.hkey === key); },
  });
  // the legend goes into the info section, shown for the focused device only
  s.legend = host.querySelector("ul.legend");
  if (s.legend) s.legend.remove();
  s.svg = host.querySelector("svg.panel");
  // a screen patch's last frame, kept across a redraw of the row: shown until the next one
  if (s.frame && s.loaded && s.loaded.screen) s.panel.frame(s.frame);
}

/** The player's or speaker's panel: its name, a symbol, its two meters (the speaker's: the master) and its jacks. */
function drawModule(s, host) {
  const M = MODULES[s.kind];
  const svg = svgEl("svg", { viewBox: `0 0 ${M.w} ${M.h}`, class: "panel module", role: "group", "aria-label": M.title, "data-module": s.kind }, host);
  svgEl("rect", { x: 0.25, y: 0.25, width: M.w - 0.5, height: M.h - 0.5, rx: 0.8, class: "mod-face" }, svg);
  for (const [hx, hy] of [[7.5, 3], [7.5, M.h - 3]]) svgEl("circle", { cx: hx, cy: hy, r: 1.6, class: "hole" }, svg);
  const t = svgEl("text", { x: M.w / 2, y: 14, "text-anchor": "middle", class: "mod-title" }, svg);
  t.textContent = M.title.toUpperCase();
  if (s.kind === "player") {
    // the symbol plays and stops the player's own output: a square while it plays, a triangle when it is
    // stopped or the rack is; the rest of the rack plays on. Play on a stopped rack starts the rack too.
    const g = svgEl("g", { class: "mod-play", role: "button", tabindex: 0 }, svg);
    svgEl("rect", { x: 7, y: 26, width: 16, height: 16, class: "mod-hit" }, g);
    svgEl("path", { d: "", class: "mod-sym" }, g);
    g.addEventListener("click", () => playPlayer(s, !(rack.playing && !s.off)));
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); g.dispatchEvent(new Event("click")); } });
    s.playSym = g;
    showPlaySym(s);
  } else if (s.kind === "lfo") {
    drawTap(s, svg);
  } else if (s.kind === "keyboard") {
    drawKeys(s, svg);
    drawOctaveButtons(s, svg);
  } else if (s.kind === "sequencer") {
    drawSteps(s, svg);
    drawSpeed(s, svg);
  } else {
    // the speaker's symbol mutes and unmutes the master: crossed out while muted
    const g = svgEl("g", { class: "mod-mute", role: "button", tabindex: 0 }, svg);
    svgEl("rect", { x: 7, y: 26, width: 16, height: 16, class: "mod-hit" }, g);
    for (const r of [2, 4.5, 7]) svgEl("circle", { cx: 15, cy: 34, r, class: "mod-sym" }, g);
    svgEl("path", { d: "M9,40 L21,28", class: "mod-x" }, g);
    g.addEventListener("click", () => setMuted(!rack.muted));
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setMuted(!rack.muted); } });
    s.muteSym = g;
    showMuted(s);
  }
  // the meters, -60..0 dBFS, bottom up (the keyboard has its keys instead, the sequencer its steps)
  if (s.kind !== "keyboard" && s.kind !== "sequencer") {
    // each bar is three rects, one above the other: green, then the yellow part and the orange or red part, drawn only
    // as far as the level reaches (showMeters)
    s.barParts = [6, 17].map((x) => {
      svgEl("rect", { x: x + 1, y: 50, width: 5, height: 40, class: "mod-meter-bg" }, svg);
      return [0, 1, 2].map(() => svgEl("rect", { x: x + 1, y: 90, width: 5, height: 0, class: "mod-meter" }, svg));
    });
    s.bars = s.barParts.map((parts) => parts[0]);
  }
  // the fader across the meters (the player's level, the speaker's master volume, the LFO's speed), its value under them
  if (s.kind === "player" || s.kind === "speaker" || s.kind === "lfo") drawFader(s, svg, FADERS[s.kind](s));
  // the panel's legend: the keyboard's over each of its two groups of outs, audio and MIDI
  if (s.kind === "keyboard") for (const [x, t] of [[22, "AUDIO OUT"], [57, "CV OUT"], [80, "MIDI OUT"]]) svgEl("text", { x, y: 95, "text-anchor": "middle", class: "mod-label" }, svg).textContent = t;
  for (const j of M.jacks) {
    if (j.usb) { usbSocket(svg, M, j); continue; }
    const g = svgEl("g", { class: "jack" + ((j.dir || M.dir) === "out" ? " out" : "") }, svg);
    svgEl("circle", { cx: j.x, cy: j.y, r: 3.1, class: "jack-nut" }, g);
    svgEl("circle", { cx: j.x, cy: j.y, r: 1.7, class: "jack-hole" }, g);
    svgEl("title", {}, g).textContent = `${M.title} ${j.name}`;
    const l = svgEl("text", { x: j.x, y: j.y - 4.6, "text-anchor": "middle", class: "mod-label" }, svg);
    l.textContent = (j.label || j.name).toUpperCase();
  }
  s.svg = svg;
}

// a module's USB socket: the Genius's sizes (devices.js: its USB A flat, the tongue at the top; its
// USB B upright), mm
const USB_SOCKET = { A: { w: 14.75, h: 7 }, B: { w: 13, h: 11 }, C: { w: 9.5, h: 4 } };

/** A module's MIDI out `j` drawn as a USB socket: the shell, opening and tongue from devices.js's
 * usbA or usbB (the Genius's), then the jack's group over it, its box the socket's (style.css .jack-usb: the
 * highlights), as a device's USB socket is drawn; the label over the socket. The hit area stays the jack's circle at
 * its centre (attachJacks). */
function usbSocket(svg, M, j) {
  const { w, h } = USB_SOCKET[j.usb], x = +(j.x - w / 2).toFixed(2), y = +(j.y - h / 2).toFixed(2), name = `${M.title} ${j.name}`;
  for (const c of j.usb === "A" ? usbA(x, y, w, h, "top", name) : j.usb === "C" ? usbC(x, y, w, h, name) : usbB(x, y, w, h, name)) deco(svg, c);
  const g = svgEl("g", { class: "jack usb" + ((j.dir || M.dir) === "out" ? " out" : "") }, svg);
  svgEl("rect", { x, y, width: w, height: h, rx: 0.6, class: "jack-usb" }, g);
  svgEl("title", {}, g).textContent = name;
  svgEl("text", { x: j.x, y: +(j.y - 4.6).toFixed(2), "text-anchor": "middle", class: "mod-label" }, svg).textContent = (j.label || j.name).toUpperCase();
}

// tap tempo: the taps kept, and the gap (ms) after which the next tap starts again
const TAP_KEEP = 5, TAP_RESET = 4000;

/** A tap on LFO `s`'s tap tempo: its speed in Hz from the time between the last taps (one cycle a tap, within the LFO's range, three
 * figures), or null for the first tap (or the first after a gap of TAP_RESET ms), which only starts the count. */
function tapTempo(s) {
  const t = tapNow();
  if (!s.taps || !s.taps.length || t - s.taps[s.taps.length - 1] > TAP_RESET) s.taps = [];
  s.taps.push(t);
  s.taps = s.taps.slice(-TAP_KEEP);
  if (s.taps.length < 2) return null;
  const gap = (s.taps[s.taps.length - 1] - s.taps[0]) / (s.taps.length - 1);
  if (!(gap > 0)) return null;
  return Number(Math.min(LFO_HZ.max, Math.max(LFO_HZ.min, 1000 / gap)).toPrecision(3));
}

/** The LFO's speed to the worklet. */
function sendLfo(s) { post({ type: "lfo", slot: s.slot, hz: s.hz }); }

/** LFO `s`'s tap tempo button, the first of the three in the top row of its jacks: the speed follows the time between
 * taps (one cycle a tap). */
function drawTap(s, svg) {
  const { x, y } = MODULES.lfo.tap;
  const g = svgEl("g", { class: "mod-tap", role: "button", tabindex: 0, "data-act": "tap", "aria-label": "Tap tempo: set the LFO's speed by tapping" }, svg);
  svgEl("title", {}, g).textContent = `tap tempo: the speed is one cycle a tap, from the time between the last taps (taps more than ${TAP_RESET / 1000} s apart start again)`;
  svgEl("rect", { x: x - 4.5, y: y - 4.5, width: 9, height: 9, class: "mod-hit" }, g);
  svgEl("rect", { x: x - 3.4, y: y - 2.2, width: 6.8, height: 4.4, rx: 1, class: "mod-tap-face" }, g);
  svgEl("text", { x, y: y - 4.6, "text-anchor": "middle", class: "mod-label" }, svg).textContent = "TAP";
  const tap = () => {
    const hz = tapTempo(s);
    if (hz === null) return;
    s.hz = hz; sendLfo(s); if (s.fader) s.fader.update(); changed(false);
  };
  g.addEventListener("click", tap);
  g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) tap(); } });
  g.addEventListener("mousedown", (e) => e.preventDefault());
}

// ---------------------------------------------------------------- the faders

// a module's fader, mm in its panel: the bar across both meters (x, w), the meters' top and bottom, and how far past
// them the bar's hit area reaches
const FADER = { x: 4.5, w: 21, top: 50, bottom: 90, reach: 2, bar: 2.4 };

/** The faders by module: a bar across the module's two meters that works as one vertical slider over both, for the player's level
 * (dB), the speaker's master volume (dB) and the LFO's speed (a log position, 0..1000). Each gives its `act` (the bar's
 * data-act), the range and the step a pointer rounds to, the `key` step of the arrow keys, `get` and `set` the value, `def` the
 * double-click's (`reset` instead, where it is not a position) and `text` the value written under the meters. */
const FADERS = {
  player: (s) => ({ act: "level", label: "The player's level", title: "the player's level: drag the bar (double-click: 0 dB)",
    min: PLAYER_DB.min, max: PLAYER_DB.max, step: 0.5, key: 0.5, def: 0, get: () => s.db,
    set: (v) => { s.db = v; post({ type: "level", slot: s.slot, db: s.db }); changed(false); }, text: (v) => `${v.toFixed(1)} dB` }),
  speaker: () => ({ act: "master", label: "Master volume", title: "the master volume: drag the bar (double-click: -6 dB)",
    min: -40, max: 6, step: 0.5, key: 0.5, def: -6, get: () => rack.gain,
    set: (v) => { rack.gain = v; postGain(); }, text: (v) => (rack.muted ? "muted" : `${v.toFixed(1)} dB`) }),
  lfo: (s) => ({ act: "speed", label: "The LFO's speed", title: `the LFO's speed, ${LFO_HZ.min} to ${LFO_HZ.max} Hz: drag the bar (double-click: ${LFO_HZ.init} Hz)`,
    min: 0, max: 1000, step: 1, key: 10, def: hzToPos(LFO_HZ.init), get: () => hzToPos(s.hz),
    set: (v) => { s.hz = posToHz(v); sendLfo(s); changed(false); }, reset: () => { s.hz = LFO_HZ.init; sendLfo(s); }, text: () => hzLabel(s.hz) }),
};

/** Draw module `s`'s fader `f` (FADERS) over its meters and keep it in `s.fader` ({update}): its bar at the value, as a
 * slider (role, value and keys), and the value's text under the meters. A drag on the bars sets the value from the
 * pointer's height over them; the arrow keys step it, Page up and down ten steps, Home and End its ends. */
function drawFader(s, svg, f) {
  const g = svgEl("g", { class: "mod-fader", role: "slider", tabindex: 0, "data-act": f.act, "aria-orientation": "vertical", "aria-label": f.label,
    "aria-valuemin": String(f.min), "aria-valuemax": String(f.max) }, svg);
  svgEl("title", {}, g).textContent = f.title;
  const reach = FADER.reach, span = FADER.bottom - FADER.top;
  const hit = svgEl("rect", { x: FADER.x, y: FADER.top - reach, width: FADER.w, height: span + 2 * reach, class: "mod-hit" }, g);
  const bar = svgEl("rect", { x: FADER.x, y: 0, width: FADER.w, height: FADER.bar, rx: 0.6, class: "mod-fader-bar" }, g);
  const text = svgEl("text", { x: MODULES[s.kind].w / 2, y: 95, "text-anchor": "middle", class: "mod-label mod-val", "data-act": `${f.act}-value` }, svg);
  if (options.ids && s.kind === "speaker") { g.id = "master"; text.id = "masterVal"; }
  const clamp = (v) => Math.min(f.max, Math.max(f.min, v));
  const update = () => {
    const v = clamp(f.get()), frac = (v - f.min) / (f.max - f.min);
    bar.setAttribute("y", (FADER.bottom - frac * span - FADER.bar / 2).toFixed(2));
    g.setAttribute("aria-valuenow", String(+v.toFixed(3)));
    g.setAttribute("aria-valuetext", f.text(v));
    text.textContent = f.text(v);
  };
  const apply = (v) => {
    v = clamp(Math.round(v / f.step) * f.step);
    if (v === clamp(f.get())) { update(); return; }
    f.set(+v.toFixed(3));
    update();
  };
  // the pointer's height over the bars, as a value: the hit area's box is the bars' span and `reach` mm over each end
  const at = (e) => {
    const r = hit.getBoundingClientRect ? hit.getBoundingClientRect() : null;
    if (!r || !r.height) return null;
    const mm = FADER.top - reach + (e.clientY - r.top) / r.height * (span + 2 * reach);
    return f.min + clamp01((FADER.bottom - mm) / span) * (f.max - f.min);
  };
  let drag = null;
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const v = at(e);
    if (v === null) return;
    e.preventDefault();
    focusOn(g);
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
    drag = e.pointerId;
    apply(v);
  });
  g.addEventListener("pointermove", (e) => {
    if (drag !== e.pointerId) return;
    const v = at(e);
    if (v !== null) apply(v);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) g.addEventListener(type, (e) => { if (drag === e.pointerId) { drag = null; changed(); } });
  g.addEventListener("mousedown", (e) => e.preventDefault());
  g.addEventListener("dblclick", (e) => { e.preventDefault(); if (f.reset) { f.reset(); update(); } else apply(f.def); changed(); });
  g.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const v = f.get(), k = f.key * (e.shiftKey ? 10 : 1);
    if (e.key === "ArrowUp" || e.key === "ArrowRight") apply(v + k);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") apply(v - k);
    else if (e.key === "PageUp") apply(v + 10 * f.key);
    else if (e.key === "PageDown") apply(v - 10 * f.key);
    else if (e.key === "Home") apply(f.min);
    else if (e.key === "End") apply(f.max);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  s.fader = { update };
  update();
}
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// ---------------------------------------------------------------- the sequencer

/** The sequencer's clock, length and steps to the worklet. */
function sendSeq(s) { post({ type: "seq", slot: s.slot, bpm: s.bpm, length: s.length, notes: s.notes.slice(), gates: s.gates.slice() }); }

/** The sequencer's picker (its header's second row): its pattern (a new one replaces the steps), and a new random walk. */
function seqPicker(s, pick) {
  const sel = createSelector({ titleClass: "head-pick", menuClass: "head-menu", act: "pattern", label: "The sequencer's pattern", title: "a built-in pattern: choosing one replaces the steps" });
  sel.setItems(SEQ_LOOPS.map((k) => ({ value: k, label: SEQ_NAMES[k] })));
  sel.value = s.loop;
  sel.onChange = (v) => setLoop(s, v);
  pick.appendChild(sel.el);
  s.selectors.push(sel);
  s.loopSel = sel;
  const re = button("↻", "A new random walk", "reseed", () => setLoop(s, "walk", 1 + Math.floor(Math.random() * SEQ_SEED.max)));
  re.title = "a new random walk (a new seed; the link and the file keep it)";
  pick.appendChild(re);
}

/**
 * The sequencer's speed on its panel: a horizontal slider directly under the step indicator (a bar on a track, as the
 * faders' bars on theirs), the BPM written over its right end. A drag sets it, the arrow keys step it (Page up and down ten
 * steps, Home and End its ends), a double-click resets it.
 */
function drawSpeed(s, svg) {
  const x0 = SPEED.x, x1 = SPEED.x + SPEED.w, y = SPEED.y, reach = 3;
  const g = svgEl("g", { class: "mod-speed", role: "slider", tabindex: 0, "data-act": "bpm", "aria-orientation": "horizontal", "aria-label": "The sequencer's speed in BPM",
    "aria-valuemin": String(SEQ_BPM.min), "aria-valuemax": String(SEQ_BPM.max) }, svg);
  svgEl("title", {}, g).textContent = `the clock, ${SEQ_BPM.min} to ${SEQ_BPM.max} BPM, a step a sixteenth note: drag the bar (double-click: ${SEQ_BPM.init}); a gate cable on its clock in steps it instead`;
  const hit = svgEl("rect", { x: x0 - reach, y: y - reach, width: SPEED.w + 2 * reach, height: 2 * reach, class: "mod-hit" }, g);
  svgEl("rect", { x: x0, y: y - 0.4, width: SPEED.w, height: 0.8, rx: 0.4, class: "mod-meter-bg" }, g);
  const bar = svgEl("rect", { x: 0, y: y - 2, width: 2.4, height: 4, rx: 0.6, class: "mod-fader-bar" }, g);
  const text = svgEl("text", { x: x1, y: SPEED.y - 4.5, "text-anchor": "end", class: "mod-label mod-val", "data-act": "bpm-value" }, svg);
  svgEl("text", { x: x0, y: SPEED.y - 4.5, class: "mod-label" }, svg).textContent = "SPEED";
  const clamp = (v) => Math.min(SEQ_BPM.max, Math.max(SEQ_BPM.min, v));
  const update = () => {
    const v = clamp(s.bpm), frac = (v - SEQ_BPM.min) / (SEQ_BPM.max - SEQ_BPM.min);
    bar.setAttribute("x", (x0 + frac * SPEED.w - 1.2).toFixed(2));
    g.setAttribute("aria-valuenow", String(v));
    g.setAttribute("aria-valuetext", `${v} BPM`);
    text.textContent = `${v} BPM`;
  };
  const apply = (v) => {
    v = clamp(Math.round(v));
    if (v === s.bpm) { update(); return; }
    s.bpm = v;
    sendSeq(s);
    changed(false);
    update();
  };
  const at = (e) => {
    const r = hit.getBoundingClientRect ? hit.getBoundingClientRect() : null;
    if (!r || !r.width) return null;
    const mm = x0 - reach + (e.clientX - r.left) / r.width * (SPEED.w + 2 * reach);
    return SEQ_BPM.min + clamp01((mm - x0) / SPEED.w) * (SEQ_BPM.max - SEQ_BPM.min);
  };
  let drag = null;
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const v = at(e);
    if (v === null) return;
    e.preventDefault();
    focusOn(g);
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
    drag = e.pointerId;
    apply(v);
  });
  g.addEventListener("pointermove", (e) => {
    if (drag !== e.pointerId) return;
    const v = at(e);
    if (v !== null) apply(v);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) g.addEventListener(type, (e) => { if (drag === e.pointerId) { drag = null; changed(); } });
  g.addEventListener("mousedown", (e) => e.preventDefault());
  g.addEventListener("dblclick", (e) => { e.preventDefault(); apply(SEQ_BPM.init); changed(); });
  g.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") apply(s.bpm + k);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") apply(s.bpm - k);
    else if (e.key === "PageUp") apply(s.bpm + 10);
    else if (e.key === "PageDown") apply(s.bpm - 10);
    else if (e.key === "Home") apply(SEQ_BPM.min);
    else if (e.key === "End") apply(SEQ_BPM.max);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  s.speed = { update };
  update();
}

/** Sequencer `s` plays loop `loop` (SEQ_LOOPS; the random walk from `seed`, else its own): its steps replaced. */
function setLoop(s, loop, seed = s.seed) {
  if (!SEQ_LOOPS.includes(loop)) return;
  s.loop = loop;
  s.seed = Math.max(SEQ_SEED.min, Math.min(SEQ_SEED.max, Math.round(seed)));
  Object.assign(s, seqLoop(loop, s.seed));
  if (s.loopSel) s.loopSel.value = loop;
  sendSeq(s);
  showSteps(s);
  changed();
}

/** Step `i` of sequencer `s` takes `note` (semitones, SEQ_NOTE) and/or `gate` (on or off). */
function setStep(s, i, { note, gate } = {}, now = true) {
  if (!Number.isInteger(i) || i < 0 || i >= SEQ_STEPS) return;
  if (Number.isFinite(note)) s.notes[i] = Math.max(SEQ_NOTE.min, Math.min(SEQ_NOTE.max, Math.round(note)));
  if (gate !== undefined) s.gates[i] = !!gate;
  sendSeq(s);
  showSteps(s);
  changed(now);
}

/**
 * The sequencer's steps, in one group the Tab key reaches: a press of the mouse or a touch on a step's bar sets
 * its note (dragging across the bars draws them), one on its gate box turns its gate on or off; with the group
 * focused, the left and right arrows choose a step, up and down change its note (with Shift an octave), Space or Enter
 * its gate. The step playing is lit.
 */
function drawSteps(s, svg) {
  const g = svgEl("g", { class: "mod-steps", role: "group", tabindex: 0, "data-act": "steps",
    "aria-label": "The sequencer's steps: the left and right arrows choose a step, up and down its note, Space its gate" }, svg);
  svgEl("title", {}, g).textContent = "Click or drag on the bars to set the steps' notes, click a box to turn its gate on or off; with the steps focused, the arrows choose a step and change its note (Shift: an octave), Space turns its gate on or off";
  s.stepEls = [];
  for (let i = 0; i < SEQ_STEPS; i++) {
    const x = SEQ_X0 + 5.6 * i;
    const bg = svgEl("rect", { x: x + 0.5, y: SEQ_TOP, width: 4.6, height: SEQ_BOTTOM - SEQ_TOP, rx: 0.4, class: "mod-step-bg", "data-step": i }, g);
    const bar = svgEl("rect", { x: x + 0.5, y: SEQ_BOTTOM, width: 4.6, height: 0, rx: 0.4, class: "mod-step-bar", "data-step": i }, g);
    const box = svgEl("rect", { x: x + 0.8, y: SEQ_GATE_Y, width: 4, height: 4, rx: 0.5, class: "mod-step-gate", "data-step": i, "data-gate": 1 }, g);
    const led = svgEl("circle", { cx: x + 2.8, cy: SEQ_LED_Y, r: 1.1, class: "mod-step-led" }, g);
    s.stepEls.push({ bg, bar, box, led });
  }
  const pos = (e) => {
    const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
    if (!r || !r.width) return null;
    const x = (e.clientX - r.left) / r.width * MODULES.sequencer.w, y = (e.clientY - r.top) / r.height * MODULES.sequencer.h;
    return { i: Math.max(0, Math.min(SEQ_STEPS - 1, Math.floor((x - SEQ_X0) / 5.6))), note: (SEQ_BOTTOM - y) / (SEQ_BOTTOM - SEQ_TOP) * SEQ_NOTE.max };
  };
  let drawing = null;
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const t = e.target && e.target.closest ? e.target.closest("[data-step]") : null;
    if (!t) return;
    e.preventDefault();
    focusOn(g);
    const i = +t.dataset.step;
    s.sel = i;
    if (t.dataset.gate) { setStep(s, i, { gate: !s.gates[i] }); return; }
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
    drawing = e.pointerId;
    const p = pos(e);
    setStep(s, i, { note: p ? p.note : s.notes[i] }, false);
  });
  g.addEventListener("pointermove", (e) => {
    if (drawing !== e.pointerId) return;
    const p = pos(e);
    if (p) { s.sel = p.i; setStep(s, p.i, { note: p.note }, false); }
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) g.addEventListener(t, (e) => { if (drawing === e.pointerId) { drawing = null; changed(); } });
  g.addEventListener("mousedown", (e) => e.preventDefault());
  g.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = s.sel;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") s.sel = (i + (e.key === "ArrowLeft" ? SEQ_STEPS - 1 : 1)) % SEQ_STEPS;
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") { setStep(s, i, { note: s.notes[i] + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1) }); }
    else if (e.key === " " || e.key === "Enter") setStep(s, i, { gate: !s.gates[i] });
    else return;
    e.preventDefault(); e.stopPropagation();
    showSteps(s);
  });
  g.addEventListener("focus", () => showSteps(s));
  g.addEventListener("blur", () => showSteps(s));
  s.stepsG = g;
  showSteps(s);
}

/** The sequencer's steps drawn from its state: each bar's height its note, each box its gate, the lit step. */
function showSteps(s) {
  if (!s.stepEls) return;
  const focused = typeof document !== "undefined" && s.stepsG && document.activeElement === s.stepsG;
  s.stepEls.forEach((el, i) => {
    const h = (SEQ_BOTTOM - SEQ_TOP) * s.notes[i] / SEQ_NOTE.max;
    el.bar.setAttribute("y", (SEQ_BOTTOM - h).toFixed(2));
    el.bar.setAttribute("height", h.toFixed(2));
    el.box.classList.toggle("on", !!s.gates[i]);
    el.led.classList.toggle("now", i === s.now);
    el.bg.classList.toggle("sel", focused && i === s.sel);
  });
}

// ---------------------------------------------------------------- the keyboard

/**
 * The keyboard's keys, y 22 to 80 (the white keys 5.6 mm wide, the black ones 3.4 mm, 60% as long), in one group the
 * Tab key reaches: a press of the mouse or a touch on a key plays it until it is let go (each pointer its own key), and
 * with the group focused the computer's keys play (KEY_CODES), the left and right arrows shift the octave. A pointer
 * held down slides: moved onto another key, its key's note off, then the new key's note on; moved off
 * the keys, its note ends (moved back on, it plays again); let go, cancelled or its capture lost, its note ends. With
 * the pointer captured by the group the event's target stays the group, so the key under it is found from its place
 * (keyAt: the event's point through the group's screen matrix onto the keys' rectangles, a black key over the white
 * ones), for a touch as for the mouse. A touch on the keys does not scroll the page: the group's touchstart and
 * touchmove are cancelled (Chrome ignores the group's touch-action none, rack.css, on an svg's inner element).
 */
function drawKeys(s, svg) {
  const g = svgEl("g", { class: "mod-keys", role: "group", tabindex: 0, "data-act": "keys",
    "aria-label": "The keyboard's keys: Z to / and Q to I play them, the left and right arrows shift the octave" }, svg);
  svgEl("title", {}, g).textContent = "Click or touch a key to play it, slide to play the keys you pass over; with the keys focused, Z to / (the lower octave) and Q to I (the upper) play them, the left and right arrows shift the octave";
  const x0 = (MODULES.keyboard.w - 15 * 5.6) / 2, y0 = 22, wh = 58, bw = 3.4, bh = 35;
  s.keys = [];
  const white = [], black = [];
  for (let i = 0; i < KEYS; i++) (WHITE.includes(i % 12) ? white : black).push(i);
  const place = (i) => { const o = Math.floor(i / 12), w = WHITE.indexOf(i % 12); return o * 7 + w; };
  for (const i of white) s.keys[i] = svgEl("rect", { x: x0 + 5.6 * place(i), y: y0, width: 5.6, height: wh, rx: 0.5, class: "mod-key white", "data-key": i }, g);
  for (const i of black) s.keys[i] = svgEl("rect", { x: x0 + 5.6 * place(i - 1) + 5.6 - bw / 2, y: y0, width: bw, height: bh, rx: 0.4, class: "mod-key black", "data-key": i }, g);
  // the keys held across a redraw of the row stay down
  for (const note of s.down.keys()) { const k = s.keys[note - noteOf(s, 0)]; if (k) k.classList.add("down"); }
  // the octave shift and the keys' range, centred between the octave buttons
  s.keyLabel = svgEl("text", { x: MODULES.keyboard.w / 2, y: y0 + wh + 5.4, "text-anchor": "middle", class: "mod-label" }, svg);
  showOctave(s);
  // the keys' rectangles in the group's space, the black keys first (they lie over the white ones)
  const rects = [...black, ...white].map((i) => ({ i, x: +s.keys[i].getAttribute("x"), w: +s.keys[i].getAttribute("width"), h: WHITE.includes(i % 12) ? wh : bh }));
  const keyAt = (e) => {
    const m = g.getScreenCTM ? g.getScreenCTM() : null;
    if (!m || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return null;
    const v = m.inverse(), x = v.a * e.clientX + v.c * e.clientY + v.e, y = v.b * e.clientX + v.d * e.clientY + v.f;
    const r = rects.find((k) => x >= k.x && x < k.x + k.w && y >= y0 && y < y0 + k.h);
    return r ? r.i : null;
  };
  const keyOfTarget = (e) => { const t = e.target && e.target.closest ? e.target.closest(".mod-key") : null; return t ? +t.dataset.key : null; };
  // each pointer held down on the keys: the key under it (null off the keys)
  const sliding = new Map();
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    // the key pressed: the event's target (a press is not captured yet), else the one at its place
    let i = keyOfTarget(e);
    if (i === null) i = keyAt(e);
    if (i === null) return;
    e.preventDefault();
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
    focusOn(g);
    sliding.set(e.pointerId, i);
    keyDown(s, i, `p${e.pointerId}`);
  });
  g.addEventListener("pointermove", (e) => {
    if (!sliding.has(e.pointerId)) return;
    const by = `p${e.pointerId}`, i = keyAt(e), was = sliding.get(e.pointerId);
    // within the key it holds, or still off the keys: nothing. On the key it was on but no longer holds (another
    // pointer had it first, or the octave changed): it plays it now
    if (i === was && (i === null || s.down.get(noteOf(s, i)) === by)) return;
    sliding.set(e.pointerId, i);
    keyUpBy(s, by);
    if (i !== null) keyDown(s, i, by);
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) g.addEventListener(t, (e) => { sliding.delete(e.pointerId); keyUpBy(s, `p${e.pointerId}`); });
  // a touch on the keys never pans the page: Chrome takes touch-action from the outer svg only, not from this group
  // (its touch-action none in rack.css is not enough there), and a pan would cancel the slide's pointer
  for (const t of ["touchstart", "touchmove"]) g.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  g.addEventListener("mousedown", (e) => e.preventDefault());
  g.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); setOctave(s, s.octave + (e.key === "ArrowLeft" ? -1 : 1)); return; }
    const i = KEY_CODES[e.code];
    if (i === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) keyDown(s, i, `key:${e.code}`);
  });
  g.addEventListener("keyup", (e) => { if (KEY_CODES[e.code] !== undefined) { e.stopPropagation(); keyUpBy(s, `key:${e.code}`); } });
  // the computer's keys let go when the keys lose the focus (no key-up comes then)
  g.addEventListener("blur", () => { for (const by of [...s.down.values()]) if (by.startsWith("key:")) keyUpBy(s, by); });
  s.keysG = g;
}

/**
 * The keyboard's octave buttons: on the line under the keys, down at the left end, up at the right,
 * the shift and the keys' range between them (showOctave). Each is a button the Tab key reaches, pressed by a click,
 * a touch, Enter or Space, and drives setOctave as the header's select and the arrow keys do; at KEY_OCTAVE's limit
 * it is disabled (aria-disabled, dimmed, a press does nothing) and stays focusable, so the focus is not lost there.
 */
function drawOctaveButtons(s, svg) {
  const w = 9, h = 6, y = 81.5, x0 = (MODULES.keyboard.w - 15 * 5.6) / 2;
  s.octaveBtns = [[-1, x0], [1, MODULES.keyboard.w - x0 - w]].map(([by, x]) => {
    const g = svgEl("g", { class: "mod-oct", role: "button", tabindex: 0, "data-act": by < 0 ? "octave-down" : "octave-up" }, svg);
    svgEl("rect", { x, y, width: w, height: h, rx: 0.8, class: "mod-oct-face" }, g);
    const cx = x + w / 2, cy = y + h / 2, d = 1.1 * by;
    svgEl("path", { d: `M${cx - d},${cy - 1.8} L${cx + d},${cy} L${cx - d},${cy + 1.8}`, class: "mod-oct-sym" }, g);
    const title = svgEl("title", {}, g);
    const press = () => { if (g.getAttribute("aria-disabled") !== "true") setOctave(s, s.octave + by); };
    g.addEventListener("click", press);
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) press(); } });
    return { g, by, title };
  });
  showOctave(s);
}

/** An octave shift as shown: +1, 0, -2. */
const octaveText = (o) => `${o > 0 ? "+" : ""}${o}`;

/** The keyboard's octave shift and the lowest and highest notes under its keys; its octave buttons' state. */
function showOctave(s) {
  const lo = KEY_BASE + 12 * s.octave, range = `${noteName(lo)} TO ${noteName(lo + KEYS - 1)}`;
  if (s.keyLabel) s.keyLabel.textContent = `OCTAVE ${octaveText(s.octave)}: ${range}`;
  for (const b of s.octaveBtns || []) {
    const to = s.octave + b.by, off = to < KEY_OCTAVE.min || to > KEY_OCTAVE.max, which = b.by < 0 ? "down" : "up";
    b.g.setAttribute("aria-disabled", String(off));
    b.g.classList.toggle("off", off);
    const label = off ? `Octave ${which}: the keyboard is at octave ${octaveText(s.octave)}, the ${b.by < 0 ? "lowest" : "highest"}`
      : `Octave ${which}: from ${octaveText(s.octave)} to ${octaveText(to)}`;
    b.g.setAttribute("aria-label", label);
    b.title.textContent = label;
  }
}

/** The MIDI note of key `i` (0..24) of keyboard `s`, at its octave. */
const noteOf = (s, i) => KEY_BASE + 12 * s.octave + i;

/** Key `i` of keyboard `s` goes down, held by `by` (a pointer, a computer key): a note on at its velocity. A key
 * already held is not played again. */
function keyDown(s, i, by) {
  if (i < 0 || i >= KEYS) return;
  const note = noteOf(s, i);
  if (note > 127 || s.down.has(note)) return;
  s.down.set(note, by);
  if (s.keys && s.keys[i]) s.keys[i].classList.add("down");
  post({ type: "midi", slot: s.slot, status: 0x90, d1: note, d2: s.velocity });
  s.played = (s.played || 0) + 1;
}

/** The note `note` of keyboard `s` ends: a note off. */
function noteUp(s, note) {
  if (!s.down.has(note)) return;
  s.down.delete(note);
  const i = note - KEY_BASE - 12 * s.octave;
  if (s.keys && s.keys[i]) s.keys[i].classList.remove("down");
  post({ type: "midi", slot: s.slot, status: 0x80, d1: note, d2: 0 });
}

/** Every note `by` holds on keyboard `s` ends. */
function keyUpBy(s, by) { for (const [note, b] of [...s.down]) if (b === by) noteUp(s, note); }

/** Keyboard `s`'s octave shift (KEY_OCTAVE): the notes it holds end first. */
function setOctave(s, o) {
  const to = Math.max(KEY_OCTAVE.min, Math.min(KEY_OCTAVE.max, Math.round(o)));
  if (!Number.isFinite(to) || to === s.octave) return;
  for (const note of [...s.down.keys()]) noteUp(s, note);
  s.octave = to;
  showOctave(s);
  changed(false);
}

/** Focus device `s`: its header is highlighted, its legend and tables are shown (the others folded). */
function setFocus(s) {
  if (!s || s.kind !== "device") return;
  rack.focus = s.slot;
  emit("focus", { slot: s.slot });
  for (const x of rack.row) {
    if (!x.col) continue;
    x.col.classList.toggle("focused", x.slot === s.slot);
    const nb = x.col.querySelector(".head-name");
    if (x.kind === "device" && nb) nb.setAttribute("aria-pressed", String(x.slot === s.slot));
  }
  drawInfo();
}

// ---------------------------------------------------------------- the focused device's tables

function drawInfo() {
  const s = slotOf(rack.focus);
  $("info").hidden = !s || !shown.info;
  const lb = $("legendBox");
  lb.textContent = "";
  if (!s) return;
  const m = s.model, d = panelOf(s);
  if (s.legend) lb.appendChild(s.legend);
  $("modelName").textContent = `${slotName(s)}: ${m.model}`;
  $("modelDesc").textContent = m.description || "";
  // with the note of a model offered on one firmware only of this device (data: `firmware`; delays-delays, D111)
  $("deviceNote").textContent = `${d.title}, ${d.platform}: ${d.note}${(m.firmware || {})[s.device] ? " " + m.firmware[s.device].note : ""}`;
  const tb = $("mapping");
  tb.textContent = "";
  const map = m.devices[s.device];
  for (const p of byId(m.parameters, (q) => q.id)) {
    const c = map[p.name], tr = document.createElement("tr");
    if (c.kind === "none") tr.className = "none";
    for (const t of [p.name, paramName(p.id), c.text, ""]) { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); }
    tr.lastChild.className = "val";
    valueControl(tr.lastChild, p, () => s.values[p.pid] ?? 0, (q, v) => setParam(s, q, v));
    tr.title = p.does || "";
    tr.dataset.pid = p.pid;
    tr.dataset.hkey = `p${p.pid}`;
    tr.onpointerenter = () => { tr.classList.add("hl"); s.panel.highlight(tr.dataset.hkey); };
    tr.onpointerleave = () => { tr.classList.remove("hl"); s.panel.highlight(null); };
    tb.appendChild(tr);
  }
  const off = m.parameters.filter((p) => map[p.name].kind === "none");
  $("offNote").textContent = isEmpty(s) ? throughText(s) : off.length
    ?`Not on the ${s.device}: ${off.map((p) => `${p.name} (stays at ${format(p, defaultOf(p))})`).join(", ")}. On the device they keep their default; here the table's Value sets them too.`
    : `Every parameter has a control on the ${s.device}.`;
  const uq = m.parameters.filter((p) => (p.unquantized || []).includes(s.route));
  $("routeNote").hidden = !uq.length;
  $("routeNote").textContent = uq.length
    ? `On the ${s.route === "gen" ? "Gen" : "Faust"} route, the menu${uq.length > 1 ? "s" : ""} ${uq.map((p) => p.name).join(" and ")} ${uq.length > 1 ? "are" : "is"} not quantized, as on a device (marked * in the table; docs/decisions.md D26).`
    : "";
  for (const tr of tb.children) if (uq.some((p) => p.pid === +tr.dataset.pid)) tr.classList.add("unquantized");
  drawButtons(s);
  drawOutputs(s);
  updateInfo();
}

/** What an empty device passes, as the worklet does (owl-worklet.js throughPairs): its audio ins to its outs by
 * channel, each CV out its CV in of the same rank among the device's jacks, each gate out its gate in of that rank. */
function throughText(s) {
  const rs = Object.values(s.roles), pairs = [];
  for (const signal of ["cv", "gate"]) {
    const ins = rs.filter((r) => r.signal === signal && r.dir === "in" && r.c.dir === "in");
    rs.filter((r) => r.signal === signal && r.dir === "out").forEach((r, n) => { if (ins[n]) pairs.push(`${ins[n].name} to ${r.name}`); });
  }
  return `No patch on the ${s.device}: its audio ins pass to its outs unchanged${pairs.length ? `, and ${pairs.join(", ")}` : ""}; it costs no CPU. Choose a patch in its menu.`;
}

function drawButtons(s) {
  const bs = s.model.buttons || [];
  $("buttonsBox").hidden = !bs.length;
  const tb = $("buttons");
  tb.textContent = "";
  for (const b of byId(bs, (x) => x.id)) {
    const ctl = b.devices[s.device], tr = document.createElement("tr");
    if (ctl.startsWith("none")) tr.className = "none";
    for (const t of [b.name, idName(b.id), ctl, ""]) { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); }
    tr.lastChild.className = "val";
    tr.dataset.index = bs.indexOf(b);
    holdButton(tr.lastChild, b, (ids, down) => press(s, ids, down));
    tb.appendChild(tr);
  }
  const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0]);
  $("buttonsNote").textContent = bs.length ? `Hold a button's State to press it in the patch: ${and(bs.map((b) => `${b.name} ${DOES[b.kind] || "acts"}`))}.` : "";
}

function drawOutputs(s) {
  const outs = s.model.outputs || [];
  $("outputsBox").hidden = !outs.length;
  const tb = $("outputs");
  tb.textContent = "";
  for (const o of byId(outs, (x) => x.id)) {
    const jack = o.devices[s.device], tr = document.createElement("tr");
    if (jack.startsWith("none")) tr.className = "none";
    for (const t of [o.name, idName(o.id), jack, ""]) { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); }
    tr.lastChild.className = "val";
    tr.dataset.index = outs.indexOf(o);
    tr.dataset.hkey = `o${outs.indexOf(o)}`;
    tr.onpointerenter = () => { tr.classList.add("hl"); s.panel.highlight(tr.dataset.hkey); };
    tr.onpointerleave = () => { tr.classList.remove("hl"); s.panel.highlight(null); };
    tb.appendChild(tr);
  }
  const a = s.model.audio || {}, list = (k) => (a[k] || []).map((n) => `out ${n}`).join(" + ") || "nothing";
  $("audioNote").textContent = outs.length ? `Audio out L plays the port's ${list("left")}, out R its ${list("right")}; the outputs above drive the device's CV and gate jacks.` : "";
}

/** The focused device's tables follow its values, buttons and outputs. */
function updateInfo() {
  const s = slotOf(rack.focus);
  if (!s || s.kind !== "device") return;
  for (const tr of $("mapping").children) {
    const p = s.model.parameters.find((q) => q.pid === +tr.dataset.pid), v = s.values[p.pid] ?? 0, td = tr.lastChild;
    td.textContent = format(p, v);
    td.setAttribute("aria-valuenow", v.toFixed(4));
    td.setAttribute("aria-valuetext", td.textContent);
  }
  const bs = s.model.buttons || [];
  for (const tr of $("buttons").children) {
    const b = bs[+tr.dataset.index], td = tr.lastChild, btn = td.firstChild;
    if (!b || !btn) continue;
    const on = ((s.buttons | s.held) & (1 << b.button)) !== 0;
    btn.textContent = on ? "pressed" : "press";
    btn.setAttribute("aria-pressed", String(on));
    td.classList.toggle("lit", on);
  }
  const outs = s.model.outputs || [];
  for (const tr of $("outputs").children) {
    const o = outs[+tr.dataset.index], td = tr.lastChild;
    if (!o) continue;
    const on = o.button !== undefined ? (s.buttons & (1 << o.button)) !== 0 : null;
    td.textContent = on === null ? (s.outValues[o.pid] ?? 0).toFixed(2) : on ? "on" : "off";
    td.classList.toggle("lit", on === true || (on === null && (s.outValues[o.pid] ?? 0) > 0.5));
  }
}

function updateSlot(s) {
  if (!s.panel) return;
  s.panel.update(s.values, s.buttons | s.held, s.gated);
  updateModArcs(s);
  if (rack.focus === s.slot) updateInfo();
}

function setParam(s, p, v) {
  if (s.panel) s.panel.leave(p);
  s.values[p.pid] = v;
  s.pending.delete(p.pid);
  post({ type: "param", slot: s.slot, pid: p.pid, value: v });
  updateSlot(s);
  changed(false);
}

function press(s, ids, down) {
  if (s.panel && down) s.panel.leave();
  for (const id of ids) s.held = down ? s.held | (1 << id) : s.held & ~(1 << id);
  post({ type: "button", slot: s.slot, ids, value: down });
  updateSlot(s);
}

/** A device's patch menu or route switch: load the other build into the same slot (its cables kept where they still
 * can be made, D120). */
/** Load spec `m` on `route` (null: its chosen one) into device `s`; false, with the row as it was, when the CPU
 * estimate refuses it. The spec becomes the one an Add plays. */
function changeModel(s, m, route) {
  const r = routeOf(m, route);
  // an empty device costs nothing; emptying a device leaves the patch an Add plays as it was
  const no = m.empty ? null : refusal(rack.row, rack.meter, { model: m.model, route: r }, s.slot);
  if (no) { announce(`${no}: ${theName(s)} keeps ${isEmpty(s) ? "no patch" : s.model.model}.`); return false; }
  if (s.held) press(s, BITS.filter((n) => s.held & (1 << n)), false);
  if (!m.empty) rack.lastRef = m.ref;
  // the values set on the old patch: those that differ from its defaults, by OwlProgram id, as the device's
  // knobs stay where they are when it loads another patch
  const set = s.model.parameters.filter((p) => !s.pending.has(p.pid) && s.values[p.pid] !== undefined
    && formatValue(s.values[p.pid]) !== formatValue(defaultOf(p))).map((p) => ({ id: p.id, name: p.name, v: s.values[p.pid] }));
  const was = isEmpty(s) ? null : s.model.model;
  setModel(s, m, route);
  const kept = [], dropped = [];
  for (const o of set) {
    const q = s.model.parameters.find((y) => y.id === o.id);
    if (q) { s.values[q.pid] = o.v; s.pending.delete(q.pid); kept.push(q.id === q.name ? q.id : `${q.id} (${q.name})`); } else dropped.push(o.id === o.name ? o.id : `${o.id} (${o.name})`);
  }
  const gone = validateSlot(s);
  drawRow();
  const now = m.empty ? `${theName(s)} with no patch` : s.model.model;
  const text = [];
  if (gone.length) text.push(`Removed ${gone.length > 1 ? `${gone.length} cables` : "a cable"} ${now} cannot keep: ${gone.join("; ")}.`);
  if (kept.length) text.push(`Kept the value${kept.length > 1 ? "s" : ""} of ${kept.join(", ")}${was && was !== s.model.model ? ` from ${was}` : ""}.`);
  if (dropped.length) text.push(`Dropped the value${dropped.length > 1 ? "s" : ""} of ${dropped.join(", ")}: ${now} has no such parameter.`);
  cablesChanged(text.length ? text.join(" ") : null);
  load(s);
  return true;
}

/** Device `s` plays the patch `ref` (described first if need be): true when loaded, false when refused. `ref` null:
 * no patch, the device empty. */
function setPatch(s, ref, route = null) {
  if (ref === null) return Promise.resolve(s.removed ? false : changeModel(s, EMPTY, null));
  return withSpecs([ref], () => {
    const m = specOf(ref);
    if (!m) throw new Error(`the catalogue has no patch ${refKey(ref)}`);
    if (s.removed) return false;
    // a screen patch on a device without its OLED: refused, as the CPU estimate refuses
    if (!offersOn(m, s.device)) { announce(`${m.model} draws its own screen, which ${theName(s)} has not (${OLED_DEVICES.join(" and ")} only): ${theName(s)} keeps ${isEmpty(s) ? "no patch" : s.model.model}.`); return false; }
    return changeModel(s, m, route);
  });
}

// ---------------------------------------------------------------- the jacks, the attenuators and the arcs

/** After a draw: the slot's jacks become patch points (focusable, with a hit area of at least 24 CSS px). */
function attachJacks(s) {
  const svg = s.svg;
  for (const r of Object.values(s.roles)) r.g = null;
  const cs = s.kind === "device" ? panelOf(s).controls.filter((c) => c.kind === "jack" || c.kind === "port") : MODULES[s.kind].jacks;
  const gs = svg.querySelectorAll(":scope > g.jack, :scope > g.port");
  cs.forEach((c, i) => {
    const g = gs[i], r = c.id && s.roles[c.id];
    if (!g || !r) return;
    r.g = g;
    g.dataset.jack = c.id;
    g.dataset.slot = s.slot;
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.insertBefore(svgEl("circle", { cx: c.x, cy: c.y, r: rack.hit, class: "jack-hit" }), g.firstChild);
    const end = { build: s.slot, jack: c.id };
    // a click must not focus the jack; the keyboard reaches it with Tab
    g.addEventListener("mousedown", (e) => e.preventDefault());
    g.addEventListener("pointerdown", (e) => dragStart(e, s, c.id));
    g.addEventListener("pointermove", dragMove);
    g.addEventListener("pointerup", dragEnd);
    g.addEventListener("pointercancel", dragCancel);
    g.addEventListener("lostpointercapture", dragCancel);
    g.addEventListener("pointerenter", () => { cab.hoverJack = end; });
    g.addEventListener("pointerleave", () => { if (cab.hoverJack && sameEnd(cab.hoverJack, end)) cab.hoverJack = null; });
    g.addEventListener("keydown", (e) => jackKey(e, s, c.id));
    // the focused jack is scrolled into the row's view (Tab, the arrow keys)
    g.addEventListener("focus", () => intoView(g));
  });
  if (s.kind === "device") { attachPots(s); attachModArcs(s); }
}

/** Scroll the row's view (sideways) and the page (up and down) so that element `el` is in sight, with a margin. */
function intoView(el) {
  const view = $("rack").parentElement, r = el.getBoundingClientRect(), v = view.getBoundingClientRect(), m = 24;
  if (r.left < v.left + m) view.scrollLeft -= v.left + m - r.left;
  else if (r.right > v.right - m) view.scrollLeft += r.right - (v.right - m);
  const r2 = el.getBoundingClientRect();
  if (r2.top < m) window.scrollBy(0, r2.top - m);
  else if (r2.bottom > window.innerHeight - m) window.scrollBy(0, r2.bottom - (window.innerHeight - m));
}

/** The Lich's and Modular's CV attenuators set their jacks' gains, keyed "<slot>:<jack>". */
function attachPots(s) {
  const d = panelOf(s), gs = s.svg.querySelectorAll(":scope > g.pot"), cs = d.controls.filter((c) => c.kind === "pot");
  cs.forEach((c, i) => {
    const g = gs[i];
    if (!g || !c.jack) return;
    const jack = d.controls.find((x) => x.id === c.jack), what = `${jack ? jackName(jack) : c.jack} attenuator`;
    g.classList.add("live");
    g.dataset.jack = c.jack;
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "slider");
    g.setAttribute("aria-label", `${what} on ${slotName(s)}`);
    g.setAttribute("aria-valuemin", "0");
    g.setAttribute("aria-valuemax", "1");
    const R = c.r * 0.86, cap = g.querySelector(".knob-cap"), ptr = g.querySelector(".knob-ptr");
    g.insertBefore(svgEl("path", { d: arcPath(c.x, c.y, R, 1), class: "knob-track", "stroke-width": c.r * 0.2 }), cap);
    const arc = g.insertBefore(svgEl("path", { d: arcPath(c.x, c.y, R, 0), class: "knob-arc", "stroke-width": c.r * 0.2 }), cap);
    const title = g.querySelector("title") || svgEl("title", {}, g);
    const get = () => s.gains[c.jack] ?? POT_DEFAULT;
    const show = () => {
      const v = get();
      arc.setAttribute("d", arcPath(c.x, c.y, R, Math.max(v, 0.0001)));
      ptr.setAttribute("transform", `rotate(${-135 + 270 * v} ${c.x} ${c.y})`);
      g.setAttribute("aria-valuenow", v.toFixed(3));
      g.setAttribute("aria-valuetext", `${Math.round(v * 100)} %`);
      g.dataset.gain = v.toFixed(4);
      title.textContent = `${what}: ${Math.round(v * 100)} % of its CV reaches its knob's parameter. Drag, scroll or arrow keys; double-click: closed (0).`;
    };
    const set = (v) => { const x = clamp(v); if (x === get()) return; s.gains = { ...s.gains, [c.jack]: x }; show(); sendCables(); changed(false); };
    let y0 = 0, v0 = 0, on = false;
    g.addEventListener("pointerdown", (e) => { on = true; y0 = e.clientY; v0 = get(); try { g.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } e.preventDefault(); focusOn(g); });
    g.addEventListener("pointermove", (e) => { if (on) set(v0 + (y0 - e.clientY) / (e.shiftKey ? 600 : 150)); });
    for (const t of ["pointerup", "pointercancel"]) g.addEventListener(t, () => { on = false; });
    g.addEventListener("wheel", (e) => { e.preventDefault(); set(get() - Math.sign(e.deltaY) * (e.shiftKey ? 0.002 : 0.01)); }, { passive: false });
    g.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.002 : 0.01;
      const to = { ArrowUp: get() + step, ArrowRight: get() + step, ArrowDown: get() - step, ArrowLeft: get() - step,
        PageUp: get() + 0.1, PageDown: get() - 0.1, Home: 0, End: 1 }[keyOf(e)];
      if (to === undefined) return;
      e.preventDefault();
      set(to);
    });
    g.addEventListener("dblclick", (e) => { e.preventDefault(); set(POT_DEFAULT); });
    show();
  });
}

/** The second arc: a modulated knob's or encoder's effective value, from the meter. */
function attachModArcs(s) {
  s.mods = [];
  const d = panelOf(s);
  for (const kind of ["knob", "encoder"]) {
    const gs = s.svg.querySelectorAll(`:scope > g.${kind}`), cs = d.controls.filter((c) => c.kind === kind);
    cs.forEach((c, i) => {
      const g = gs[i];
      if (!g || !g.classList.contains("mapped") || c.slot === "R") return;
      const R = c.r + 0.55;
      const edge = svgEl("path", { d: "", class: "mod-edge" }, g), arc = svgEl("path", { d: "", class: "mod-arc" }, g);
      const map = s.model.devices[s.device];
      const param = kind === "knob" ? () => s.model.parameters.find((p) => map[p.name] && map[p.name].kind === "knob" && map[p.name].knob === c.slot) || null
        : () => (s.panel ? s.panel.selection[c.slot] : null);
      s.mods.push({ c, g, R, edge, arc, param });
    });
  }
  updateModArcs(s);
}

/** The pids of the slot's parameters a cable's CV drives (a cable on the CV input of the control that has them). */
function cvPids(s) {
  const map = s.model.devices[s.device], pids = new Set();
  for (const k of rack.cables) {
    if (k.to.build !== s.slot) continue;
    const r = s.roles[k.to.jack];
    if (!r || r.signal !== "cv") continue;
    const via = Object.entries(r.c.via || {});
    const p = via.length && s.model.parameters.find((q) => map[q.name] && map[q.name].kind !== "none" && via.every(([n, x]) => map[q.name][n] === x));
    if (p) pids.add(p.pid);
  }
  return pids;
}

/** The parameters a cable's CV drives, {pid: their effective value 0..1} from the meter: the OLED's bars. */
function cvValues(s) {
  const out = {}, eff = s.effective || {};
  for (const pid of cvPids(s)) if (Number.isFinite(eff[pid])) out[pid] = eff[pid];
  return out;
}

function updateModArcs(s) {
  if (!s.mods) return;
  const pids = cvPids(s), eff = s.effective || {};
  for (const m of s.mods) {
    const p = m.param(), v = p && pids.has(p.pid) ? eff[p.pid] : undefined;
    const on = v !== undefined && Number.isFinite(v);
    const dd = on ? arcPath(m.c.x, m.c.y, m.R, Math.max(0.0001, Math.min(1, v))) : "";
    m.arc.setAttribute("d", dd); m.edge.setAttribute("d", dd);
    m.g.classList.toggle("modulated", on);
    if (on) m.g.dataset.effective = v.toFixed(4); else delete m.g.dataset.effective;
  }
}

/** The jacks' hit radius (mm): at least 12 CSS px (24 across, WCAG 2.2 2.5.8) at every zoom, at least the
 * socket's nut; where two hit areas overlap, the nearest jack takes the pointer. */
function hitRadius() {
  const r = Math.max(HIT_MM, HIT_PX / rack.mm);
  rack.hit = r;
  if (rack.svg) for (const h of rack.svg.querySelectorAll("circle.jack-hit")) h.setAttribute("r", r.toFixed(2));
  return r;
}

// ---------------------------------------------------------------- patching on the panels

/** A pointer's place in row mm. */
function svgPoint(e) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(rack.svg.getScreenCTM().inverse());
  return { x: p.x, y: p.y };
}

/** A jack's place in row mm (its panel's place plus its own), with its slot and role; null if not drawn. */
function jackPos(end) {
  const s = slotOf(end.build), r = s && s.roles[end.jack];
  return r && r.g && s.x !== undefined ? { x: s.x + r.c.x, y: s.y + r.c.y, s, r } : null;
}

/** The nearest jack of any panel within the hit radius of `pt` (row mm) that `ok` accepts, as an end, or null. */
function jackAt(pt, ok = () => true) {
  let best = null, bd = Infinity;
  for (const s of rack.row) {
    if (s.x === undefined) continue;
    for (const r of Object.values(s.roles)) {
      if (!r.g) continue;
      const end = { build: s.slot, jack: r.id }, dd = Math.hypot(s.x + r.c.x - pt.x, s.y + r.c.y - pt.y);
      if (dd <= rack.hit && dd < bd && ok(end)) { best = end; bd = dd; }
    }
  }
  return best;
}

/** While a cable is held from end `fixed`: the jacks of every panel it can go to light up, the others dim. */
function markTargets(fixed, skip = -1) {
  for (const s of rack.row) {
    if (!s.svg) continue;
    s.svg.classList.toggle("patching", fixed !== null);
    for (const r of Object.values(s.roles)) {
      if (!r.g) continue;
      const here = { build: s.slot, jack: r.id }, me = fixed !== null && sameEnd(here, fixed);
      const can = fixed !== null && !me && !cableBetween(fixed, here, skip).why;
      r.g.classList.toggle("can", can);
      r.g.classList.toggle("cannot", fixed !== null && !can && !me);
      r.g.classList.toggle("picked", me);
    }
  }
}

/**
 * A press on a jack: a drag from it to a jack of any panel. The jack is the nearest one to the pointer
 * (hit areas overlap at a small zoom), not the one whose area took the press.
 */
function dragStart(e, s, id) {
  if (e.button !== 0 || cab.drag) return;
  const near = jackAt(svgPoint(e)) || { build: s.slot, jack: id };
  if (!patchable(roleOf(near))) return;
  e.preventDefault();
  try { s.roles[id].g.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
  const here = near, at = cablesAt(here);
  // a patched jack: its (last) cable's plug comes off, to move or remove it; with Ctrl or Cmd a new cable instead
  const index = at.length && !(e.ctrlKey || e.metaKey) ? at[at.length - 1] : -1;
  const k = rack.cables[index];
  const fixed = index < 0 ? here : sameEnd(k.from, here) ? k.to : k.from;
  cab.drag = { index, fixed, origin: here, pointer: e.pointerId, touch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY,
    cx: e.clientX, cy: e.clientY, at: svgPoint(e), target: null, moved: false };
  markTargets(fixed, index);
}

/** The drag's pointer at (cx, cy): its place, the lit jack under it (of any panel), the wire. */
function dragAt(cx, cy) {
  const dr = cab.drag;
  dr.cx = cx; dr.cy = cy;
  dr.at = svgPoint({ clientX: cx, clientY: cy });
  dr.target = jackAt(dr.at, (j) => sameEnd(j, dr.origin) || !cableBetween(dr.fixed, j, dr.index).why);
  for (const s of rack.row) for (const r of Object.values(s.roles)) if (r.g) r.g.classList.toggle("target", !!dr.target && sameEnd(dr.target, { build: s.slot, jack: r.id }));
  renderCables();
}

/** Autoscroll: the pointer within EDGE px of the row view's left or right edge scrolls it that way, faster
 * nearer the edge; 0 elsewhere or when the view cannot scroll further. */
function edgeStep(cx) {
  const view = $("rack").parentElement, v = view.getBoundingClientRect();
  const max = view.scrollWidth - view.clientWidth;
  if (cx < v.left + EDGE && view.scrollLeft > 0) return -Math.ceil(EDGE_STEP * Math.min(1, (v.left + EDGE - cx) / EDGE));
  if (cx > v.right - EDGE && view.scrollLeft < max) return Math.ceil(EDGE_STEP * Math.min(1, (cx - (v.right - EDGE)) / EDGE));
  return 0;
}

function autoScroll() {
  cab.scroll = 0;
  const dr = cab.drag;
  if (!dr || !dr.moved) return;
  const step = edgeStep(dr.cx);
  if (!step) return;
  const view = $("rack").parentElement, before = view.scrollLeft;
  view.scrollLeft += step;
  if (view.scrollLeft !== before) dragAt(dr.cx, dr.cy);
  cab.scroll = requestAnimationFrame(autoScroll);
}

function dragMove(e) {
  const dr = cab.drag;
  if (!dr || e.pointerId !== dr.pointer) return;
  if (Math.hypot(e.clientX - dr.x0, e.clientY - dr.y0) > 4) dr.moved = true;
  if (!dr.moved) return;
  dragAt(e.clientX, e.clientY);
  if (!cab.scroll && edgeStep(e.clientX)) cab.scroll = requestAnimationFrame(autoScroll);
}

function dragDone() {
  if (cab.scroll) cancelAnimationFrame(cab.scroll);
  cab.scroll = 0;
  cab.drag = null;
  for (const s of rack.row) for (const r of Object.values(s.roles)) if (r.g) r.g.classList.remove("target");
}

function dragEnd(e) {
  const dr = cab.drag;
  if (!dr || e.pointerId !== dr.pointer) return;
  dragMove(e);
  dragDone();
  markTargets(null);
  if (!dr.moved) {
    // a click or a tap: with a jack picked up, it patches to this one; a tap picks up (tap-tap, touch)
    renderCables();
    if (cab.pick || dr.touch) pickJack(slotOf(dr.origin.build), dr.origin.jack);
    return;
  }
  const t = dr.target;
  if (dr.index < 0) {
    if (t && !sameEnd(t, dr.origin)) addCable(cableBetween(dr.fixed, t));
    else { renderCables(); announce("No cable: dropped on no jack it can go to."); }
  } else if (t && sameEnd(t, dr.origin)) {
    renderCables();
  } else if (t) {
    const k = rack.cables[dr.index], r = cableBetween(dr.fixed, t, dr.index);
    const keep = { from: sameEnd(r.from, k.from) ? k.from : r.from, to: sameEnd(r.to, k.to) ? k.to : r.to };
    const n = withCh(keep, dr.index);
    k.from = n.from; k.to = n.to;
    cablesChanged(`Moved the cable: ${cableText(k)}.`);
  } else {
    removeCables([dr.index]);
  }
}

function dragCancel(e) {
  const dr = cab.drag;
  if (!dr || (e && e.pointerId !== dr.pointer)) return;
  dragDone();
  markTargets(cab.pick);
  renderCables();
}

/** Enter on a jack, or a tap: pick it up; on a second jack (of any panel), patch the two; on the same, put it back. */
function pickJack(s, id) {
  const r = s.roles[id], here = { build: s.slot, jack: id };
  if (!cab.pick) {
    if (!patchable(r)) { announce(`${r ? r.name : id}: not patchable.`); return; }
    cab.pick = here;
    markTargets(here);
    const kind = KIND_NAME[r.signal] || r.signal;
    announce(`Picked up ${endText(here)} (${kind} ${r.dir}): Enter on a lit jack patches a cable to it, Escape puts it back.`);
    return;
  }
  const from = cab.pick;
  if (sameEnd(from, here)) { cancelPick(); return; }
  const c = cableBetween(from, here);
  if (c.why) { announce(`${endText(from)} cannot go to ${endText(here)}: ${c.why}.`); return; }
  cab.pick = null;
  markTargets(null);
  addCable(c);
}

function cancelPick() {
  if (!cab.pick) return;
  const p = cab.pick;
  cab.pick = null;
  markTargets(null);
  announce(`Put ${endText(p)} back: no cable.`);
}

/**
 * The nearest jack from `from` in direction (dx, dy), on any panel (row mm): the arrow keys cross panel edges
 *. The score favours the direction: the distance along it plus twice the distance across.
 */
function jackToward(from, dx, dy) {
  const at = jackPos(from);
  if (!at) return null;
  let best = null, bd = Infinity;
  for (const s of rack.row) {
    if (s.x === undefined) continue;
    for (const r of Object.values(s.roles)) {
      if (!r.g || (s.slot === from.build && r.id === from.jack)) continue;
      const vx = s.x + r.c.x - at.x, vy = s.y + r.c.y - at.y, along = vx * dx + vy * dy, across = Math.abs(vx * dy - vy * dx);
      if (along <= 0.5) continue;
      const score = along + 2 * across;
      if (score < bd) { bd = score; best = r; }
    }
  }
  return best;
}

function jackKey(e, s, id) {
  const here = { build: s.slot, jack: id };
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pickJack(s, id); }
  else if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault(); e.stopPropagation();
    const at = cablesAt(here);
    if (at.length) removeCables(at); else announce(`${endText(here)} has no cable.`);
  } else if (e.key === "Escape") { e.stopPropagation(); cancelPick(); }
  else if (keyOf(e).startsWith("Arrow")) {
    // the arrow keys move to the nearest jack that way, on this panel or across its edge on the next
    e.preventDefault();
    const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[keyOf(e)];
    const best = jackToward(here, dx, dy);
    if (best) best.g.focus();
  }
}

/**
 * A wire from a to b (jack places in row mm, jackPos), D118's Bezier: within a panel its sag cut above that panel's
 * bottom, between two panels side by side above the lowest panel bottom of the row; stacked (a narrow
 * screen), a wire between two panels runs down the lane at the side of the upper one, `lane` its place in it.
 */
function wirePath(a, b, lane = 0) {
  if (a.s === b.s) return cablePath(a.x, a.y, b.x, b.y, a.s.y + panelSize(a.s).h);
  if (!rack.narrow) return cablePath(a.x, a.y, b.x, b.y, rack.bottom);
  const [u, l] = a.y <= b.y ? [a, b] : [b, a], X = rack.laneX + LANE_STEP * (lane % LANES), f = (v) => v.toFixed(2);
  const y0 = u.y + 6, y1 = Math.max(y0, l.y - 6);
  return `M${f(u.x)},${f(u.y)} C${f(u.x)},${f(u.y + 5)} ${f(X)},${f(u.y + 1)} ${f(X)},${f(y0)} L${f(X)},${f(y1)}`
    + ` C${f(X)},${f(l.y - 1)} ${f(l.x)},${f(l.y + 5)} ${f(l.x)},${f(l.y)}`;
}

/**
 * The row's cable layer (the row SVG's last group, row mm, D151): every cable as a wire with a plug on each end, a
 * cable between two panels as one too; and the cable being dragged, from its fixed end to the pointer.
 */
function renderCables() {
  const layer = rack.layer;
  if (!layer) return;
  layer.textContent = "";
  layer.style.setProperty("--cable-opacity", cab.opacity);
  const dr = cab.drag && cab.drag.moved ? cab.drag : null;
  let lane = 0;
  rack.cables.forEach((k, i) => {
    const a = jackPos(k.from), z = jackPos(k.to);
    if (!a || !z || (dr && dr.index === i)) return;
    const sig = a.r.signal, across = a.s !== z.s;
    const g = svgEl("g", { class: `cable ${sig}${i === cab.hoverCable ? " hover" : ""}${across ? " across" : ""}`, "data-index": i }, layer);
    const col = PALETTE[k.color % PALETTE.length][0];
    const p = wirePath(a, z, across ? lane++ : 0);
    svgEl("path", { d: p, class: "cable-edge" }, g);
    svgEl("path", { d: p, class: "cable-wire", stroke: col }, g);
    svgEl("path", { d: p, class: "cable-hit" }, g);
    for (const r of [a, z]) plug(g, r.x, r.y, r.r.signal, col);
    g.addEventListener("pointerenter", () => hoverCable(i, true));
    g.addEventListener("pointerleave", () => hoverCable(i, false));
    g.addEventListener("pointerdown", (e) => {
      const j = jackAt(svgPoint(e));
      if (j) { e.stopPropagation(); dragStart(e, slotOf(j.build), j.jack); }
    });
  });
  // the cable being dragged: from its fixed end to the lit jack under the pointer, else to the pointer
  if (dr) {
    const f = jackPos(dr.fixed), t = dr.target ? jackPos(dr.target) : null, to = t || { x: dr.at.x, y: dr.at.y, s: null };
    if (f) {
      const color = dr.index >= 0 ? rack.cables[dr.index].color : rack.nextColor % PALETTE.length;
      const g = svgEl("g", { class: `cable ${f.r.signal} dragging` }, layer);
      const col = PALETTE[color % PALETTE.length][0];
      const p = t ? wirePath(f, t) : cablePath(f.x, f.y, to.x, to.y, Math.max(rack.bottom, f.y, to.y));
      svgEl("path", { d: p, class: "cable-edge" }, g);
      svgEl("path", { d: p, class: "cable-wire", stroke: col }, g);
      plug(g, f.x, f.y, f.r.signal, col);
      plug(g, to.x, to.y, f.r.signal, col);
    }
  }
  const top = layer.querySelector(".cable.hover");
  if (top) layer.appendChild(top);
  for (const s of rack.row) {
    for (const r of Object.values(s.roles)) {
      if (!r.g) continue;
      const at = cablesAt({ build: s.slot, jack: r.id });
      r.g.classList.toggle("patched", at.length > 0);
      const kind = r.signal === "cv" ? "CV" : r.signal === "gate" ? "gate" : r.signal === "midi" ? "MIDI" : "audio";
      r.g.setAttribute("aria-label", `${r.name} on ${slotName(s)}, ${kind} ${r.dir === "io" ? "in/out" : r.dir}` + (at.length
        ? `, patched: ${at.map((i) => cableText(rack.cables[i])).join(", ")}` : patchable(r) ? "" : ", not patchable"));
    }
  }
}

function hoverCable(i, on) {
  if (on) cab.hoverCable = i; else if (cab.hoverCable === i) cab.hoverCable = -1;
  const layer = rack.layer;
  if (layer) {
    for (const g of layer.querySelectorAll(".cable[data-index]")) g.classList.toggle("hover", +g.dataset.index === cab.hoverCable);
    const top = layer.querySelector(".cable.hover");
    if (top) layer.appendChild(top);
  }
  for (const tr of $("cables").children) tr.classList.toggle("hl", +tr.dataset.index === cab.hoverCable);
}


/** The cable table: every cable of the row, from and to ("jack on device"), its level, colour and a remove button. */
function drawCableTable() {
  const tb = $("cables");
  tb.textContent = "";
  rack.cables.forEach((k, i) => {
    const tr = document.createElement("tr");
    tr.dataset.index = i;
    const text = cableText(k);
    tr.title = text;
    for (const t of [endText(k.from), endText(k.to), ""]) { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); }
    tr.lastChild.className = "val level";
    const [col, cname] = PALETTE[k.color % PALETTE.length];
    const ctd = document.createElement("td"), cb = document.createElement("button");
    cb.type = "button"; cb.className = "swatch"; cb.style.setProperty("--swatch", col);
    cb.textContent = cname;
    cb.setAttribute("aria-label", `Colour of ${text}: ${cname}; change it`);
    cb.title = "the cable's colour: click for the next (or point at the cable and press C)";
    cb.onclick = () => recolor(i);
    ctd.appendChild(cb);
    const rtd = document.createElement("td"), rb = document.createElement("button");
    rb.type = "button"; rb.className = "remove"; rb.textContent = "remove";
    rb.setAttribute("aria-label", `Remove ${text}`);
    rb.onclick = () => removeCables([i]);
    rtd.appendChild(rb);
    tr.append(ctd, rtd);
    tr.onpointerenter = () => hoverCable(i, true);
    tr.onpointerleave = () => hoverCable(i, false);
    tb.appendChild(tr);
  });
  $("cablesEmpty").hidden = rack.cables.length > 0;
  updateCableLevels();
}

function recolor(i) {
  const k = rack.cables[i];
  if (!k) return;
  k.color = (k.color + 1) % PALETTE.length;
  cablesChanged(`${cableText(k)}: ${PALETTE[k.color][1]}.`);
}

const dbfs = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/** The table's Level: a CV or gate cable's volts from the meter; an audio cable's source peak (dBFS); "-" stopped. */
function updateCableLevels() {
  const volts = {};
  for (const k of (rack.meter && rack.meter.cables) || []) volts[`${k.from}>${k.to}`] = k.volts;
  for (const tr of $("cables").children) {
    const k = rack.cables[+tr.dataset.index], td = tr.querySelector("td.level");
    if (!k || !td) continue;
    if (!rack.playing || !rack.meter) { td.textContent = "-"; continue; }
    const r = roleOf(k.from), src = slotOf(k.from.build);
    if (r && r.signal === "audio") {
      const db = src ? dbfs(src.peak[endCh(k.from) ?? 0] || 0) : -Infinity;
      td.textContent = db > -99 ? `${db.toFixed(1)} dB` : "silent";
    } else {
      const v = volts[`${k.from.build}:${k.from.jack}>${k.to.build}:${k.to.jack}`];
      td.textContent = v === undefined ? "-" : `${v.toFixed(2)} V`;
    }
  }
}

// a control of a panel focused (the keyboard): its device is focused, as a click on it does
listen(document, "focusin", (e) => {
  const p = e.target && e.target.closest && root.contains(e.target) && e.target.closest("svg.rack-panel");
  const s = p && slotOf(+p.dataset.slot);
  if (s && s.kind === "device" && rack.focus !== s.slot) setFocus(s);
});

// the keys over the whole page: Escape puts a picked-up jack back; Delete or Backspace removes the pointed-at cable
// (or the pointed-at jack's cables); C changes the pointed-at cable's colour; H hides or shows the cables
listen(document, "keydown", (e) => {
  const t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
  if (e.key === "Escape") {
    if (!$("addMenu").hidden) { openAddMenu(false); $("addDevice").focus(); return; }
    if (cab.drag) dragCancel(null); cancelPick(); return;
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Delete" || e.key === "Backspace") {
    if (cab.hoverCable >= 0) { e.preventDefault(); removeCables([cab.hoverCable]); }
    else if (cab.hoverJack && cablesAt(cab.hoverJack).length) { e.preventDefault(); removeCables(cablesAt(cab.hoverJack)); }
  } else if ((e.key === "c" || e.key === "C") && cab.hoverCable >= 0) recolor(cab.hoverCable);
});

// ---------------------------------------------------------------- audio

function post(m, transfer) { if (rack.node && !rack.dead) rack.node.port.postMessage(m, transfer || []); }

/**
 * The screen patches' frames (D187, D202; docs/screen.md): while the rack plays, each SCREEN_MS, every Genius and
 * Magus whose build has a screen (its ready said so) sends the firmware page its drawing holds (the title left out)
 * to the worklet, whose build draws its screen over it between two audio blocks and sends it back (`screen`, above);
 * a slot's frame on its way is not asked again. The other devices keep the firmware's default screen. `on` false
 * (Stop, destroy()) stops them; the last frame stays shown.
 */
function screenFrames(on) {
  clearInterval(rack.screen.timer);
  rack.screen.timer = 0;
  for (const s of devicesIn()) s.screenPending = false;
  if (!on || rack.dead) return;
  rack.screen.timer = setInterval(() => {
    if (!rack.playing || rack.dead) return;
    for (const s of devicesIn()) {
      if (s.screenPending || !s.loaded || !s.loaded.screen || !s.panel) continue;
      const sc = s.panel.screen();
      if (!sc) continue;
      s.screenPending = true;
      const buf = sc.pixels.slice().buffer;
      post({ type: "screen", id: s.loadId, slot: s.slot, pixels: buf }, [buf]);
    }
  }, SCREEN_MS);
}

/** The `cables` message: the whole list, with each device's jacks (patching.js buildSpec) by slot; the stereo ends
 * with their channels. */
function sendCables() {
  if (!rack.node) return;
  const builds = {}, gains = {};
  for (const s of devicesIn()) {
    builds[s.slot] = buildSpec(s.device, s.model);
    for (const [j, g] of Object.entries(s.gains)) gains[`${s.slot}:${j}`] = g;
  }
  post({ type: "cables", id: ++rack.msgId, builds, gains,
    cables: rack.cables.map((k) => ({ from: { ...k.from }, to: { ...k.to }, uid: k.uid })) });
}

/** Load slot `s` into the worklet: a module at once, a device's build fetched first. */
async function load(s) {
  if (!rack.node || s.removed) return;
  const id = ++rack.msgId;
  s.loadId = id;
  s.loaded = null;
  // a screen patch's frames are the build's: none until the new one is ready
  s.frame = null; s.screenPending = false;
  if (s.kind !== "device") {
    post({ type: "load", id, slot: s.slot, module: s.kind });
    if (s.kind === "player") { post({ type: "play", slot: s.slot, on: !s.off }); post({ type: "level", slot: s.slot, db: s.db || 0 }); setSource(s, s.source); }
    if (s.kind === "lfo") sendLfo(s);
    if (s.kind === "sequencer") sendSeq(s);
    post({ type: "order", id: ++rack.msgId, slots: rack.row.map((x) => x.slot) });
    return;
  }
  if (isEmpty(s)) {
    // an empty device: nothing to fetch; the worklet passes its ins to its outs
    post({ type: "load", id, slot: s.slot, empty: true, name: NO_PATCH });
    post({ type: "order", id: ++rack.msgId, slots: rack.row.map((x) => x.slot) });
    return;
  }
  const m = s.model, route = s.route;
  status(`loading ${m.model}${route ? ` (${route})` : ""} on ${theName(s)}...`);
  try {
    // the build's text from the catalogue: the page's fetch of its file, the library's of its web build
    const code = await catalogue.code(s.spec.ref, route ?? null);
    if (typeof code !== "string") throw new Error("the catalogue gave no code");
    if (id !== s.loadId || s.removed) return;
    post({ type: "load", id, slot: s.slot, code, values: loadValues(s) });
    // a new slot joins the end of the worklet's order: tell it the row's
    post({ type: "order", id: ++rack.msgId, slots: rack.row.map((x) => x.slot) });
  } catch (err) {
    status(`could not fetch ${m.model}: ${err.message || err}`, true);
  }
}

function message(m) {
  if (m.type === "ready") {
    const s = slotOf(m.slot);
    if (!s || m.id !== s.loadId) return;
    s.loaded = s.kind === "device" ? { model: s.model.model, route: s.route, name: m.name, names: m.names, values: m.values, ms: m.ms, screen: !!m.screen } : { module: m.module };
    // a library patch's parameters with no `init` start at the build's values, the first load only
    const own = s.kind === "device" && s.pending.size > 0;
    if (own) takeBuildValues(s, m.values);
    const how = s.route === "cpp" ? ", a C++ screen patch," : s.route ? `, the ${s.route === "gen" ? "Gen" : "Faust"} route,` : "";
    if (s.kind === "device" && m.empty) status(`${theName(s)}: no patch, its ins passed to its outs`);
    else if (s.kind === "device") status(`${theName(s)}: ${s.model.model}${how} loaded in ${Math.round(m.ms)} ms${m.screen ? ", its OLED at 25 fps while playing" : ""}`);
    if (s.kind === "device" && s.panel) s.panel.update(s.values, s.buttons | s.held, s.gated); // the OLED's registered names
    if (own) updateSlot(s); // the state is as it was: these values are its defaults now
    // a new build starts without cables: patch the list in again
    sendCables();
  } else if (m.type === "screen") {
    // a screen patch's frame, drawn by the slot's build over the firmware page; one of an old build is
    // dropped
    const s = slotOf(m.slot);
    if (!s || s.kind !== "device") return;
    if (m.id === s.loadId) s.screenPending = false;
    if (!m.drawn || m.id !== s.loadId || !s.loaded || !s.loaded.screen || !s.panel) return;
    s.frame = new Uint8Array(m.pixels);
    s.panel.frame(s.frame);
    s.frames = (s.frames || 0) + 1;
    rack.screen.frames++;
  } else if (m.type === "cables") {
    rack.cablesAnswer = { id: m.id, cables: m.cables, dropped: m.dropped, run: m.run };
    // the stereo ends' channels as the worklet gave them: sent back with every list
    for (const c of m.cables || []) {
      const k = rack.cables.find((x) => x.uid === c.uid);
      if (!k) continue;
      for (const side of ["from", "to"]) if (c[side] && (c[side].ch === 0 || c[side].ch === 1) && stereo(roleOf(k[side]))) k[side].ch = c[side].ch;
    }
  } else if (m.type === "order") {
    rack.order = { id: m.id, slots: m.slots, run: m.run };
  } else if (m.type === "overload") {
    overloaded(m);
  } else if (m.type === "budget") {
    setBudget(m);
    cpuShow(rack.playing ? rack.meter : null, { force: true });
  } else if (m.type === "error") {
    const s = slotOf(m.slot);
    status(`could not load ${s && s.kind === "device" ? `${s.model.model} on ${theName(s)}` : "a slot"}: ${m.message}`, true);
  } else if (m.type === "meter") {
    if (!rack.playing) return;
    rack.meter = m;
    for (const [id, x] of Object.entries(m.slots || {})) {
      const s = slotOf(+id);
      if (!s) continue;
      s.peak = x.peak || [0, 0];
      // the sequencer's step playing
      if (x.kind === "sequencer" && s.kind === "sequencer" && x.step !== s.now) { s.now = x.step; showSteps(s); }
      if (x.kind !== "build" || s.kind !== "device") continue;
      const changed = x.buttons !== s.buttons;
      s.buttons = x.buttons; s.gated = x.gated | 0; s.outValues = x.values || {}; s.effective = x.effective || {};
      if (changed) updateSlot(s);
      updateModArcs(s);
      if (s.panel) s.panel.live(s.buttons | s.held, s.gated);
    }
    showMeters(m.peak);
    updateCableLevels();
    updateInfo();
    cpuShow(m);
  }
}

/** The meters: every slot's peaks on its header; the master's on the speaker's panel. A level meter is green, and only
 * the part of its bar over the yellow threshold is yellow, over the orange one orange, and red instead of orange for
 * CLIP_HOLD_MS after a peak above 0 dBFS (meter.js). */
function showMeters(master) {
  const w = (x) => Math.max(0, Math.min(100, (dbfs(x) + 60) / 60 * 100)) || 0;
  const now = clock();
  for (const s of rack.row) {
    // the LFO's meters show its value, 0..1; the others peaks in dBFS
    const value = s.kind === "lfo" || s.kind === "sequencer";
    const lw = (x) => (value ? Math.max(0, Math.min(100, 100 * x)) : w(x));
    const pk = s.kind === "speaker" ? master : s.peak;
    if (!s.clipAt) s.clipAt = [-Infinity, -Infinity];
    // one colour per channel, from the peak the slot's bars show (the speaker's: the master)
    const col = [0, 1].map((c) => {
      if (value) return null;
      const r = meterColour(pk[c] || 0, now, s.clipAt[c]);
      s.clipAt[c] = r.clipAt;
      return r.colour;
    });
    // the bars' fill, as fractions of the scale; the LFO's and the sequencer's show a value, in one colour
    const fills = [0, 1].map((c) => lw(s.peak[c] || 0) / 100);
    const barFills = [0, 1].map((c) => lw(pk[c] || 0) / 100);
    (s.meters || []).forEach((el, c) => {
      el.style.width = `${(fills[c] * 100).toFixed(1)}%`;
      if (col[c]) el.setAttribute("data-level", col[c]);
      // only the part over a threshold is in that threshold's colour: the gradient's stops are fractions of this
      // element's width, which is the fill
      const bands = col[c] ? meterBands(fills[c], col[c] === "red") : [{ colour: "green", from: 0, to: fills[c] }];
      el.setAttribute("data-bands", bandsText(bands));
      el.style.background = fills[c] > 0 ? bandsGradient(bands, fills[c]) : "";
    });
    if (s.barParts) {
      s.barParts.forEach((parts, c) => {
        const bands = col[c] ? meterBands(barFills[c], col[c] === "red") : barFills[c] > 0 ? [{ colour: "green", from: 0, to: barFills[c] }] : [];
        parts.forEach((r, i) => {
          const b = bands[i];
          r.setAttribute("y", (90 - 40 * (b ? b.to : 0)).toFixed(2));
          r.setAttribute("height", (b ? 40 * (b.to - b.from) : 0).toFixed(2));
          if (b) r.setAttribute("data-level", b.colour);
          else r.removeAttribute("data-level");
        });
      });
    }
  }
}

/** The bands as text for the page's checks: "green 0-0.9 yellow 0.9-0.95". */
function bandsText(bands) { return bands.map((b) => `${b.colour} ${+b.from.toFixed(3)}-${+b.to.toFixed(3)}`).join(" "); }

const BAND_COLOURS = { green: "#22c55e", yellow: "#eab308", orange: "#f97316", red: "#ef4444" };
/** A left-to-right gradient with a hard stop at each band's end, for an element filled to `fill` of the scale. */
function bandsGradient(bands, fill) {
  const stops = bands.map((b) => {
    const a = (100 * b.from / fill).toFixed(2), z = (100 * b.to / fill).toFixed(2);
    return `${BAND_COLOURS[b.colour]} ${a}% ${z}%`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

async function start() {
  try {
    if (rack.dead) return;
    if (!rack.ctx) {
      // the page's context (options.context), else one of the rack's own at 48 kHz, closed by destroy()
      rack.ownCtx = !options.context;
      rack.ctx = options.context || new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
      await rack.ctx.audioWorklet.addModule(workletUrl);
      // destroyed while the worklet loaded: close what was made, start nothing
      if (rack.dead) { if (rack.ownCtx && rack.ctx.state !== "closed") await rack.ctx.close(); return; }
      rack.node = new AudioWorkletNode(rack.ctx, "owl-processor", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      rack.node.connect(rack.ctx.destination);
      rack.node.port.onmessage = (e) => message(e.data);
      rack.fileEl = rack.fileEl || new Audio();
      rack.fileEl.loop = true;
      postGain();
      // the rack's modules are its only sources: a Player removed before the audio started leaves no sound
      post({ type: "modules", on: true });
      // the modules first (at once), then the builds, in the row's order
      for (const s of rack.row) if (s.kind !== "device") load(s);
      post({ type: "order", id: ++rack.msgId, slots: rack.row.map((s) => s.slot) });
      sendCables();
      await Promise.all(devicesIn().map((s) => load(s)));
      post({ type: "order", id: ++rack.msgId, slots: rack.row.map((s) => s.slot) });
    }
    await rack.ctx.resume();
    rack.playing = true;
    screenFrames(true);
    if (modulesOf("player").some((s) => s.source === "file") && rack.fileEl.src) rack.fileEl.play();
    showPlaying();
  } catch (err) {
    status(`audio could not start: ${err.message || err}`, true);
  }
}

/** The Play button shows whether the rack runs (Sound when stopped, Stop when running), in the normal button colours both ways; the player's symbol whether the player is heard. */
function showPlaying() {
  const on = !!rack.playing;
  $("play").textContent = on ? "Stop" : "Sound";
  for (const s of rack.row) if (s.playSym) showPlaySym(s);
}

/** The master volume to the worklet: none while muted. */
function postGain() { post({ type: "gain", db: rack.muted ? -Infinity : rack.gain }); }

/** Mute or unmute the master (the speaker's symbol, D173); the volume is kept. */
function setMuted(on) {
  rack.muted = !!on;
  postGain();
  for (const s of rack.row) if (s.muteSym) showMuted(s);
  for (const s of rack.row) if (s.kind === "speaker" && s.fader) s.fader.update();
}

/** The speaker's symbol: its circles, crossed out while muted. */
function showMuted(s) {
  s.muteSym.setAttribute("aria-label", rack.muted ? "Unmute" : "Mute");
  s.muteSym.setAttribute("aria-pressed", String(rack.muted));
  s.muteSym.classList.toggle("on", rack.muted);
}

/** The player's own output on or off; turned on while the rack is stopped, the rack starts. */
function playPlayer(s, on) {
  s.off = !on;
  post({ type: "play", slot: s.slot, on });
  if (on && !rack.playing) start(); else showPlaySym(s);
}

/** The player's symbol: a square (Stop) while the player is heard, else a triangle (Play). */
function showPlaySym(s) {
  const on = !!rack.playing && !s.off;
  s.playSym.setAttribute("aria-label", on ? "Stop the player" : "Play the player");
  s.playSym.classList.toggle("on", on);
  s.playSym.querySelector(".mod-sym").setAttribute("d", on ? "M10,29 L20,29 L20,39 L10,39 Z" : "M11,28 L21,34 L11,40 Z");
}

async function stop() {
  if (rack.dead) return;
  screenFrames(false);
  if (rack.ctx) await rack.ctx.suspend();
  if (rack.fileEl) rack.fileEl.pause();
  rack.playing = false;
  showPlaying();
  // stopped: the meters at zero, the outputs at 0 or off, the cables' Level "-"
  for (const s of rack.row) {
    s.peak = [0, 0];
    if (s.kind !== "device") continue;
    s.buttons = 0; s.gated = 0; s.outValues = {}; s.effective = {};
    if (s.panel) s.panel.live(s.held, 0);
    updateSlot(s);
  }
  showMeters([0, 0]);
  updateCableLevels();
  cpuShow(null, { force: true });
}

/** Player `s`'s source: a test signal, or the page's one input, the microphone or a file (the latest choice
 * of mic or file is the input of every player on either). */
async function setSource(s, kind) {
  s.source = kind;
  changed(false);
  if (!rack.ctx) return;
  const input = kind === "mic" || kind === "file";
  const others = modulesOf("player").some((x) => x !== s && (x.source === "mic" || x.source === "file"));
  if (!input && others) { post({ type: "source", slot: s.slot, kind }); return; }
  if (rack.inputNode) { try { rack.inputNode.disconnect(rack.node); } catch (e) { /* not connected */ } rack.inputNode = null; }
  if (rack.fileEl) rack.fileEl.pause();
  if (kind === "mic") {
    try {
      if (!rack.mic) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        rack.mic = rack.ctx.createMediaStreamSource(stream);
      }
      rack.inputNode = rack.mic;
    } catch (err) {
      status(`no microphone: ${err.message || err}`, true);
      return;
    }
  } else if (kind === "file") {
    if (!rack.fileEl.src) { rack.filePlayer = s; $("file").click(); return; }
    rack.fileNode = rack.fileNode || rack.ctx.createMediaElementSource(rack.fileEl);
    rack.inputNode = rack.fileNode;
    if (rack.playing) rack.fileEl.play();
  }
  if (rack.inputNode) rack.inputNode.connect(rack.node);
  post({ type: "source", slot: s.slot, kind: input && rack.inputNode ? "input" : input ? "none" : kind });
}

function status(text, bad = false) {
  $("status").textContent = text;
  $("status").classList.toggle("bad", bad);
  emit("status", { text, bad });
  if (bad) emit("error", { message: text });
}

/** The CPU shares on the headers and the bar (rack-cpu.js showCpu, into this rack's bar), and the `cpu` event. */
function cpuShow(meter, opts = {}) {
  const before = cpu.last;
  showCpu(rack.row, meter, { ...opts, rackEl: $("rackCpu") });
  if (cpu.last !== before && cpu.shown) emit("cpu", { share: cpu.shown.sum, limit: cpu.limit });
}

// ---------------------------------------------------------------- the state (rack-state.js's, with refs: D200)
//
// The row as rack-state.js's state: the devices (number = place among the devices), the modules
// and the cables; each device with its catalogue `ref` too (the link's and the file's formats keep only `patch`, the
// spec's name, and its route). The page keeps it where it wants (web/rack.html: the address's hash, written on
// `change`) and gives it back with load().

/** The row as rack-state.js's state, each device with its `ref`. */
function rowState() {
  const devs = devicesIn(), num = new Map(devs.map((s, n) => [s.slot, n]));
  const devices = devs.map((s) => {
    const vals = {};
    for (const p of byId(s.model.parameters, (q) => q.id)) {
      const v = s.values[p.pid];
      // a value its build has not given yet is left out; one set before then is kept, even in the middle
      if (s.pending.has(p.pid)) continue;
      if (v !== undefined && (formatValue(v) !== formatValue(defaultOf(p)) || fromBuild(p))) vals[p.id] = v;
    }
    for (const c of panelOf(s).controls) {
      if (c.kind !== "pot" || !c.jack) continue;
      const g = s.gains[c.jack];
      if (g !== undefined && formatValue(g) !== formatValue(POT_DEFAULT)) vals[c.jack] = g;
    }
    // an empty device: `patch` null, its attenuators only
    if (isEmpty(s)) return { device: s.device, patch: null, vals, ref: null };
    const d = { device: s.device, patch: s.model.model, vals, ref: s.spec.ref };
    return s.route && s.route !== s.spec.route ? { device: s.device, patch: s.model.model, route: s.route, vals, ref: s.spec.ref } : d;
  });
  const end = (e) => {
    const s = slotOf(e.build), dev = s.kind === "device" ? num.get(s.slot) : s.kind, n = s.kind === "device" ? 0 : modulesOf(s.kind).indexOf(s);
    return { dev, ...(n > 0 ? { n } : {}), jack: e.jack, ...(stereo(roleOf(e)) ? { ch: e.ch } : {}) };
  };
  return { devices, players: modulesOf("player").map((s) => ({ source: s.source, db: s.db || 0 })), speaker: modulesOf("speaker").length > 0,
    lfos: modulesOf("lfo").map((s) => ({ hz: s.hz })),
    keyboards: modulesOf("keyboard").map((s) => ({ octave: s.octave, velocity: s.velocity })),
    sequencers: modulesOf("sequencer").map((s) => ({ loop: s.loop, seed: s.seed, bpm: s.bpm, length: s.length, notes: s.notes.slice(), gates: s.gates.slice() })),
    cables: rack.cables.filter((k) => slotOf(k.from.build) && slotOf(k.to.build)).map((k) => ({ from: end(k.from), to: end(k.to), color: k.color })) };
}

/** The row changed (a device, a cable, a value): the `change` event, `now` false for a knob being turned (the page
 * may wait a little before it writes, as web/rack.html's link does). Not before the first load. */
function changed(now = true) {
  if (rack.linked && !rack.dead) emit("change", { now });
}

/** The checks' options (rack-state.js validate): the row's limit (two on a narrow screen, D154), the palette, the
 * devices this rack offers. */
function checkOpts() {
  return { max: media(NARROW).matches ? NARROW_MAX : MAX_DEVICES, colors: PALETTE.length, offered };
}

/** The refs of a state's devices (null where it names none): `ref`, else the spec named `patch` (or `fallback`'s). */
function refsOf(devs, fallback = {}) {
  return devs.map((d) => {
    if (!d || typeof d !== "object" || d.invalid !== undefined) return null;
    if (d.ref !== undefined && d.ref !== null) return d.ref;
    // `patch: null`: an empty device, which names no patch
    if (d.patch === null) return null;
    const name = d.patch ?? fallback.patch;
    return typeof name === "string" ? refOfName(name) : null;
  });
}

/** A device by its ref only (the library's state): named as its spec, so that validate finds it. */
const named = (devs, refs) => devs.map((d, i) => (d && typeof d === "object" && refs[i] && specOf(refs[i]) && d.ref !== undefined ? { ...d, patch: specOf(refs[i]).model } : d));

/**
 * Replace the row by a state (rack-state.js's, from a link, a file or state()): its patches described first, then
 * checked by validate (what the rack cannot use is left out with a note) and built (buildRow). `notes`: the notes
 * so far (a link's parse); `fallback`: {device, patch} for a device that names none (a phase-1 link), by default
 * the first device offered and the list's first patch. Resolves to the notes; at once when every patch is known.
 */
function loadState(st, { notes = [], fallback = null } = {}) {
  const src = st && typeof st === "object" ? st : {};
  const first = rack.list[0] && specOf(rack.list[0].ref);
  const fb = fallback || { device: offered[0], patch: first ? first.model : undefined };
  const devs = Array.isArray(src.devices) ? src.devices : [];
  const refs = refsOf(devs, fb);
  return withSpecs(refs, () => {
    const models = [...new Set(refs.map((r) => r && specOf(r)).filter(Boolean))];
    const v = validate({ ...src, devices: named(devs, refs) }, DEVICES, models, { ...checkOpts(), fallback: fb });
    return buildRow(v.state, [...notes, ...v.notes], models);
  });
}

/**
 * Build the row from a checked state (validate's: a link's, an imported file's or an example's; D161, D167): each
 * device through the CPU estimate as an Add is (D156: a device it refuses is left out with its cables and the
 * message), then the cables through the rack's own rules. Replaces the row: the old slots are unloaded;
 * while playing, the new ones are loaded. Returns `notes` with what this left out.
 */
function buildRow(st, notes, models) {
  const narrow = media(NARROW).matches;
  if (narrow && notes.some((n) => /at most \d+ devices/.test(n))) notes.push(`a narrow screen holds ${NARROW_MAX} devices (the panels stack under 860 px)`);
  for (const s of rack.row) {
    s.removed = true;
    if (s.legend) s.legend.remove();
    post({ type: "unload", id: ++rack.msgId, slot: s.slot });
  }
  rack.row = [];
  rack.cables = [];
  const slots = [];
  for (const x of st.players || []) { const p = newModule("player"); p.db = x.db || 0; p.source = x.source || "bass"; rack.row.push(p); }
  for (const x of st.lfos || []) { const l = newModule("lfo"); l.hz = x.hz; rack.row.push(l); }
  for (const x of st.keyboards || []) { const k = newModule("keyboard"); k.octave = x.octave; k.velocity = x.velocity; rack.row.push(k); }
  for (const x of st.sequencers || []) {
    const q = newModule("sequencer");
    Object.assign(q, { loop: x.loop, seed: x.seed, bpm: x.bpm, length: x.length, notes: x.notes.slice(), gates: x.gates.slice() });
    rack.row.push(q);
  }
  for (const d of st.devices) {
    // an empty device: no patch, nothing to estimate
    const m = d.patch === null ? EMPTY : models.find((x) => x.model === d.patch), route = d.route || m.route;
    const no = m.empty ? null : refusal(rack.row, null, { model: m.model, route });
    if (no) { notes.push(`${no}: the ${DEVICES[d.device].title} playing ${m.model} is left out with its cables`); slots.push(null); continue; }
    const s = newDevice(d.device, m, route);
    for (const [k, x] of Object.entries(d.vals || {})) {
      const q = s.model.parameters.find((y) => y.id === k);
      if (q) { s.values[q.pid] = x; s.pending.delete(q.pid); } else s.gains[k] = x;
    }
    rack.row.push(s);
    slots.push(s);
  }
  if (st.speaker) rack.row.push(newModule("speaker"));
  const slotFor = (e) => (typeof e.dev === "number" ? slots[e.dev] : modulesOf(e.dev)[e.n || 0]) || null;
  let next = 0;
  for (const k of st.cables) {
    const a = slotFor(k.from), b = slotFor(k.to);
    if (!a || !b) continue;
    const from = { build: a.slot, jack: k.from.jack, ...(k.from.ch !== undefined ? { ch: k.from.ch } : {}) };
    const to = { build: b.slot, jack: k.to.jack, ...(k.to.ch !== undefined ? { ch: k.to.ch } : {}) };
    const c = cableBetween(from, to);
    if (c.why) { notes.push(`cable ${cableText({ from, to })}: ${c.why}: left out`); continue; }
    rack.cables.push({ from: c.from, to: c.to, color: k.color, uid: ++rack.uid });
    next = k.color + 1;
  }
  rack.nextColor = next;
  const d0 = devicesIn()[0];
  rack.focus = d0 ? d0.slot : null;
  rack.linked = true;
  rowChanged();
  if (rack.node) for (const s of rack.row) load(s);
  return notes;
}

// ---------------------------------------------------------------- the file
//
// The row as a JSON file (rack-state.js toFile, fromFile; docs/patching-multi.md, JSON export and import): read as
// a link is (the same validate, the same buildRow), it replaces the row; a file that is refused (too long, not JSON,
// another format, a later version) leaves the row as it is, and the notice says why. Saving and picking files are
// the page's.

/** The row's file: {name, text}; the name `<first model>-rack.json`. */
function exportFile() {
  const d0 = devicesIn()[0];
  return { name: `${d0 && !isEmpty(d0) ? d0.model.model : "empty"}-rack.json`, text: fileText(rowState()) };
}

/**
 * A file's text read into the row: `what` names it in the notice ("the file x.json", "the example ..."), `said`
 * goes first in it. Resolves to {error, notes}: an error leaves the row as it was. At once when its patches are known.
 */
function importText(text, { what = "the file", said = "" } = {}) {
  // the patches it names, described before fromFile checks it (a text that is not JSON names none)
  let devs = [];
  try { const o = JSON.parse(text); devs = o && Array.isArray(o.devices) ? o.devices : []; } catch (err) { devs = []; }
  const refs = typeof text === "string" && text.length <= FILE_MAX ? refsOf(devs) : [];
  return withSpecs(refs, () => {
    const models = [...new Set(refs.map((r) => r && specOf(r)).filter(Boolean))];
    const r = fromFile(text, DEVICES, models, checkOpts());
    if (r.error) { announce(`Could not open ${what}: ${r.error}. The row is kept.`); return { error: r.error, notes: [] }; }
    const notes = buildRow(r.state, r.notes, models);
    announce(`${said}${notes.length ? `${said ? " " : ""}Opened ${what}: ${notes.join("; ")}.` : said ? "" : `Opened ${what}.`}`);
    return { error: null, notes };
  });
}

// ---------------------------------------------------------------- the rack's own controls

/** Why device `s` cannot become `device`, or null: a device not offered, or a screen patch on one without the OLED
 *. */
function deviceRefusal(s, device) {
  if (!DEVICES[device] || !offered.includes(device)) return `No device "${device}" offered.`;
  if (!offersOn(s.spec, device)) return `${s.model.model} draws its own screen, which the ${DEVICES[device].title} has not (${OLED_DEVICES.join(" and ")} only): ${theName(s)} stays.`;
  return null;
}

/** Device `s` becomes a `device`: its patch and values kept, its attenuators where the new one has them, and
 * every cable whose jacks still exist, an audio cable on the new device's jack of its channel (D206: the Witch's
 * stereo In, Out ch 0/1 <-> In L/R, Out L/R); the rest dropped. The notice names the cables moved and dropped. False
 * when it is refused. */
function setDevice(s, device) {
  const why = deviceRefusal(s, device);
  if (why) { announce(why); return false; }
  if (s.device === device) return true;
  const before = theName(s);
  // a dropped cable is named as it was, on the old device's jacks
  const was = new Map(rack.cables.map((k) => [k, cableText(k)]));
  if (s.held) press(s, BITS.filter((n) => s.held & (1 << n)), false);
  const pots = new Set(DEVICES[device].controls.filter((c) => c.kind === "pot" && c.jack).map((c) => c.jack));
  s.device = device;
  // a screen patch's frame was drawn over the other device's page: the new one's comes with the next frame
  s.frame = null;
  s.gains = Object.fromEntries(Object.entries(s.gains).filter(([j]) => pots.has(j)));
  // its audio cables by channel: each audio end on `s` with its direction and channel, before the roles change
  const mine = (e) => e.build === s.slot;
  const ends = [];
  for (const k of rack.cables) {
    for (const side of ["from", "to"]) {
      const r = mine(k[side]) && roleOf(k[side]);
      if (r && r.signal === "audio") ends.push({ k, side, dir: r.dir, ch: endCh(k[side]), jack: k[side].jack });
    }
  }
  s.roles = jackRoles(device, s.model);
  // ... each end moves to the new device's jack of its channel (a mono jack, or the stereo jack with `ch`); an end
  // whose channel the new device has not stays as it is, and validateSlot drops its cable
  const moved = new Set();
  for (const e of ends) {
    const to = audioEnds(s, e.dir).find((n) => endCh(n) === e.ch);
    if (!to) continue;
    if (to.jack !== e.jack) moved.add(e.k);
    e.k[e.side] = to;
  }
  const ofS = rack.cables.filter((k) => mine(k.from) || mine(k.to)).length;
  const gone = validateSlot(s, (k) => was.get(k) || cableText(k));
  const kept = ofS - gone.length, keptMoved = [...moved].filter((k) => rack.cables.includes(k));
  const n = (c) => (c > 1 ? `${c} cables` : "a cable");
  const keptText = !kept ? "" : `; kept ${n(kept)}${!keptMoved.length ? ""
    : ` (${keptMoved.length > 1 ? `${keptMoved.length} moved to the jacks of their channels` : "one moved to the jack of its channel"}: ${keptMoved.map((k) => cableText(k)).join("; ")})`}`;
  const goneText = gone.length ? `; removed ${n(gone.length)} it cannot keep: ${gone.join("; ")}` : "";
  drawRow();
  cablesChanged(`${before} is now ${theName(s)}${keptText}${goneText}.`);
  return true;
}

$("play").onclick = () => (rack.playing ? stop() : start());
$("addDevice").onclick = () => openAddMenu($("addMenu").hidden);
// the Add menu closes on a press outside it
// (a press in a picker leaves the pickers to their own: the selector closes itself on a press outside it)
listen(document, "pointerdown", (e) => {
  const at = (sel) => !!(e.target.closest && e.target.closest(sel));
  if (at(".selector")) closeDeviceMenus(true); else if (!at(".head-menu, .head-name")) closeDeviceMenus();
});
listen(document, "pointerdown", (e) => { if (!$("addMenu").hidden && !(e.target.closest && e.target.closest(".add-box") && root.contains(e.target))) openAddMenu(false); });
$("file").onchange = () => {
  const f = $("file").files[0];
  if (!f) return;
  rack.fileEl = rack.fileEl || new Audio();
  if (rack.fileUrl) URL.revokeObjectURL(rack.fileUrl);
  rack.fileUrl = URL.createObjectURL(f);
  rack.fileEl.src = rack.fileUrl;
  const s = rack.filePlayer && !rack.filePlayer.removed ? rack.filePlayer : modulesOf("player")[0];
  if (!s) return;
  const sel = s.col && s.col.querySelector('[data-act="source"]');
  if (sel) sel.value = "file";
  setSource(s, "file");
};
let pending = 0;
listen(window, "resize", () => {
  cancelAnimationFrame(pending);
  // a change between side by side and stacked redraws the row (the Add column says why it adds no more); else
  // the row is laid out again at the new width
  pending = requestAnimationFrame(() => { if (rack.dead) return; if (media(NARROW).matches !== rack.narrow) drawRow(); else layoutRow(); });
});

/** Stop the audio, close the context the rack made, remove its DOM and its listeners: the rack is dead after. */
async function destroy() {
  if (rack.dead) return;
  rack.dead = true;
  screenFrames(false);
  cancelAnimationFrame(pending);
  if (cab.scroll) cancelAnimationFrame(cab.scroll);
  for (const [t, type, fn, opts] of globals) t.removeEventListener(type, fn, opts);
  globals.length = 0;
  closeDeviceMenus();
  if (rack.fileEl) { rack.fileEl.pause(); rack.fileEl.removeAttribute("src"); }
  if (rack.fileUrl) URL.revokeObjectURL(rack.fileUrl);
  if (rack.mic && rack.mic.mediaStream) for (const t of rack.mic.mediaStream.getTracks()) t.stop();
  if (rack.node) { rack.node.port.onmessage = null; try { rack.node.disconnect(); } catch (err) { /* not connected */ } }
  if (rack.inputNode) { try { rack.inputNode.disconnect(); } catch (err) { /* not connected */ } }
  root.remove();
  rack.playing = false;
  if (rack.ctx && rack.ownCtx && rack.ctx.state !== "closed") await rack.ctx.close();
}

// ---------------------------------------------------------------- the API (docs/rack-library.md section 6)

const live = (slot, kind = null) => {
  if (rack.dead) throw new Error("the rack is destroyed");
  const s = slotOf(slot);
  if (!s || (kind && s.kind !== kind)) throw new Error(`no ${kind || "slot"} ${slot} in the row`);
  return s;
};
const toEnd = (e) => ({ build: e.slot, jack: e.jack, ...(e.ch === 0 || e.ch === 1 ? { ch: e.ch } : {}) });
const fromEnd = (e) => ({ slot: e.build, jack: e.jack, ...(e.ch === 0 || e.ch === 1 ? { ch: e.ch } : {}) });
const reject = (why) => { announce(why); return Promise.reject(new Error(why)); };

Object.assign(self, {
  ready: rack.ready,
  /** Add `device` playing `patch` (a ref; by default the last patch chosen, else the list's first, else none), with
   * `values` ({id: 0..1}); `empty: true` adds it with no patch, its ins passed to its outs. Resolves to its
   * slot, or rejects with the reason it is refused. */
  addDevice({ device, patch = null, values = null, empty = false } = {}) {
    if (empty) patch = null;
    return afterList(() => withSpecs([patch], () => {
      if (rack.dead) throw new Error("the rack is destroyed");
      const m = empty ? EMPTY : patch ? specOf(patch) : null;
      if (patch && !m) throw new Error(`the catalogue has no patch ${refKey(patch)}`);
      const why = addRefusal(device, m);
      if (why) { announce(why); throw new Error(why); }
      return addDevice(device, m, values).slot;
    }));
  },
  /** Add a module ("player", "speaker", "lfo", "keyboard", "sequencer"): resolves to its slot, or rejects when the row has its most. */
  addModule(kind) {
    if (!MODULES[kind]) return reject(`No module "${kind}".`);
    const s = rack.dead ? null : addModule(kind);
    return s ? Promise.resolve(s.slot) : reject(`The row has no room for another ${MODULES[kind].title.toLowerCase()}.`);
  },
  setDevice(slot, device) {
    const s = live(slot, "device");
    const why = deviceRefusal(s, device);
    return !why && setDevice(s, device) ? Promise.resolve(true) : reject(why || `No device "${device}" offered.`);
  },
  setPatch(slot, ref, route = null) { return setPatch(live(slot, "device"), ref, route); },
  remove(slot) { removeSlot(live(slot)); },
  move(slot, dir) { moveSlot(live(slot, "device"), dir < 0 ? -1 : 1); },
  /** Patch a cable: `from`, `to` {slot, jack, ch?} (devices.js's jack ids); returns its uid, or throws the reason. */
  connect(from, to, { color } = {}) {
    if (rack.dead) throw new Error("the rack is destroyed");
    const c = cableBetween(toEnd(from), toEnd(to));
    if (c.why) throw new Error(c.why);
    const k = addCable(c, false);
    if (Number.isInteger(color) && color >= 0 && color < PALETTE.length) k.color = color;
    cablesChanged(`Patched ${cableText(k)}.`);
    return k.uid;
  },
  disconnect(uid) {
    const i = rack.cables.findIndex((k) => k.uid === uid);
    if (i >= 0) removeCables([i]);
    return i >= 0;
  },
  cables() { return rack.cables.map((k) => ({ uid: k.uid, from: fromEnd(k.from), to: fromEnd(k.to), color: k.color })); },
  /** The row, left to right: [{slot, kind, device?, patch?, ref?, route?}]. */
  slots() {
    return rack.row.map((s) => (s.kind === "device" ? { slot: s.slot, kind: s.kind, device: s.device, patch: isEmpty(s) ? null : s.model.model, ref: s.spec.ref, route: s.route ?? null }
      : { slot: s.slot, kind: s.kind }));
  },
  /** Every device's patch and what its parameters, buttons and outputs are assigned to on that device, left to right:
   * [{slot, name, device, patch, title, ref, parameters: [{name, id, control}], buttons: [...], outputs: [...]}]; a
   * device with no patch is left out. */
  assignments() {
    return rack.row.filter((s) => s.kind === "device" && !isEmpty(s)).map((s) => {
      const m = s.model, map = m.devices[s.device], row = (x, ctl) => ({ name: x.name, id: idName(x.id), control: ctl });
      return { slot: s.slot, name: slotName(s), device: s.device, patch: m.model, title: m.title || m.model, ref: s.spec.ref || null,
        parameters: byId(m.parameters, (q) => q.id).map((p) => ({ name: p.name, id: paramName(p.id), control: map[p.name].text })),
        buttons: byId(m.buttons || [], (x) => x.id).map((b) => row(b, b.devices[s.device])),
        outputs: byId(m.outputs || [], (x) => x.id).map((o) => row(o, o.devices[s.device])) };
    });
  },
  setParam(slot, pid, v) {
    const s = live(slot, "device"), p = s.model.parameters.find((q) => q.pid === pid);
    if (!p) throw new Error(`no parameter ${pid} on ${theName(s)}`);
    setParam(s, p, clamp(v));
  },
  /** Device `slot`'s parameter values, {pid: 0..1}; those its build is still to give left out. */
  values(slot) { return loadValues(live(slot, "device")); },
  press(slot, button, on) { press(live(slot, "device"), [button], !!on); },
  start() { return start(); },
  stop() { return stop(); },
  state() { return rowState(); },
  load(state, opts = {}) { return afterList(() => loadState(state, opts)); },
  exportFile() { return exportFile(); },
  importText(text, opts = {}) { return afterList(() => importText(text, opts)); },
  /** A part of the rack's DOM by name (data-part: "bar", "tools", "rack", "status", ...), for the page to add to. */
  part(name) { return $(name); },
  destroy() { return destroy(); },
  // the rack's inner state and functions, for the page's tests and the console (web/rack.html's window.owlRack):
  // not the API, and synchronous where the API is not
  internal: rack,
});
rack.self = self;
rack.cpu = cpu;
rack.api = { showMeters, addDevice: (device, { empty = false } = {}) => addDevice(device, empty ? EMPTY : null), isEmpty: (slot) => isEmpty(slotOf(slot)), addModule, layoutRow, jackAt, jackPos, removeSlot: (slot) => removeSlot(slotOf(slot)), moveSlot: (slot, dir) => moveSlot(slotOf(slot), dir),
  setFocus: (slot) => setFocus(slotOf(slot)), slotName: (slot) => slotName(slotOf(slot)), cableText,
  setCables: (list) => { rack.cables = []; for (const c of list) addCable(c, false); cablesChanged(null); },
  rowState, exportFile, setDevice: (slot, device) => setDevice(slotOf(slot), device),
  setParam: (slot, pid, v) => { const s = slotOf(slot); setParam(s, s.model.parameters.find((p) => p.pid === pid), v); },
  // the keyboard's keys: key i (0..24) down or up, as a press of the mouse does; its octave
  key: (slot, i, on) => { const s = slotOf(slot); if (on) keyDown(s, i, "api"); else noteUp(s, noteOf(s, i)); },
  setOctave: (slot, o) => setOctave(slotOf(slot), o),
  // the sequencer's steps and loop, as its panel and header set them
  setStep: (slot, i, step) => setStep(slotOf(slot), i, step), setLoop: (slot, loop, seed) => setLoop(slotOf(slot), loop, seed),
  setSeq: (slot, { bpm } = {}) => { const s = slotOf(slot); if (bpm !== undefined) s.bpm = bpm; sendSeq(s); drawRow(); changed(); } };
return self;
}
