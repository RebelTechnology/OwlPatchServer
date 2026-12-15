#!/usr/bin/env node
// The rack's LFO and keyboard modules (ci/quick.d/19-rack-modules.sh), in node: the real rack worklet
// (spa/src/rack/owl-worklet.js) and the real rack component (spa/src/rack/rack-component.js, over test/dom-stub.mjs)
// joined by their messages, as the page joins them. No browser, no audio device, no network; a few seconds.
//
// The LFO:
// - an out for each shape, sine, saw, triangle, square and random, each a CV of 0 to 10 V: each one's range and
//   shape measured on the cable's volts; an older rack's cables on the unipolar, bipolar and gate outs load on the
//   out of its shape (the gate: the square's);
// - the Random out is smooth random: it moves between random points, continuously, reaching each new point as the
//   cycle ends, where it used to hold each value as a step;
// - the tap tempo button, on the panel, sets the speed from the time between taps, and the LFO's speed follows.
// The keyboard:
// - one MIDI socket, drawn as USB-C and labelled MIDI, carrying the notes; a saved rack or a link with cables on its old
//   MIDI A or B still loads, the cables on the new socket;
// - its audio outs scale a note's velocity with OwlProgram's default velocity curve, gain = (m * v + b)^2;
// - its header meter follows the level of its audio outs, with no cable on them too;
// - its CV out is the pitch of the note played, 1 V/octave from C2 as the sequencer's pitch out, and its gate out is high
//   (5 V) while a key is held.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { install } from './dom-stub.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RACK = path.join(ROOT, 'spa/src/rack');
const dom = install();

// the worklet, loaded as the browser does (its text, in a scope with AudioWorkletProcessor, registerProcessor and sampleRate)
const scope = { sampleRate: 48000, currentTime: 0, console, performance, processors: {} };
scope.AudioWorkletProcessor = class {
  constructor() { this.posts = []; this.port = { postMessage: (m) => { this.posts.push(m); this.forward?.(m); }, onmessage: null }; }
};
scope.registerProcessor = (name, cls) => { scope.processors[name] = cls; };
vm.createContext(scope);
vm.runInContext(fs.readFileSync(path.join(RACK, 'owl-worklet.js'), 'utf8'), scope, { filename: 'owl-worklet.js' });
const newWorklet = () => new scope.processors['owl-processor']();
const QUANTUM = 128;
const out2 = () => [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
const run = (E, quanta, each = null) => { for (let i = 0; i < quanta; i++) { E.process([[]], [out2()]); if (each) each(i); } };

// the page's side: the component, its audio node being the worklet
let worklet = null;
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {} async suspend() {} async close() { this.state = 'closed'; }
};
globalThis.AudioWorkletNode = class {
  constructor() {
    worklet = newWorklet();
    this.port = { postMessage: (m) => worklet.message(m), onmessage: null };
    worklet.forward = (m) => this.port.onmessage?.({ data: m });
  }
  connect() {} disconnect() {}
};
const { createRack, parseRack, formatRack } = await import(path.join(RACK, 'index.js'));
const catalogue = { list: async () => [], describe: async () => { throw new Error('none'); }, code: async () => '', refOf: () => ({}) };
const DEVICES = ['Witch', 'Modular', 'Lich', 'Genius', 'Magus'];
let clock = 0;
async function make(state = null) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const rack = createRack(host, { catalogue, devices: DEVICES, media: () => ({ matches: false }), workletUrl: 'test://owl-worklet.js', now: () => clock });
  await rack.ready;
  if (state) await rack.load(state);
  return { host, rack };
}
const start = async (rack) => { worklet = null; await rack.start(); assert.ok(rack.internal.playing, 'the rack plays'); return worklet; };
const link = (text) => parseRack(text).state;
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, expected ${b} (+-${tol})`);

let failures = 0, checks = 0;
const check = async (what, fn) => {
  checks++;
  try { await fn(); } catch (err) { failures++; console.log(`rack-modules: FAIL ${what}: ${err.stack.split('\n').slice(0, 14).join('\n  ')}`); }
};

// ---------------------------------------------------------------- the LFO's outs

const { buildSpec } = await import(path.join(RACK, 'patching.js'));
const { withMappings } = await import(path.join(RACK, 'rack-mapping.js'));
// an empty Genius: a CV in A to patch an LFO's out to
const genius = buildSpec('Genius', withMappings({ model: 'No patch', parameters: [], buttons: [], outputs: [] }, ['Genius']));
const SHAPES = ['sine', 'saw', 'triangle', 'square', 'random'];

/** A worklet with an LFO in slot 0 at `hz`, its out `jack` patched to an empty Genius's CV in A; returns it and the
 * cable's volts per quantum over `quanta`. */
function measure(jack, hz, quanta) {
  const E = newWorklet();
  E.message({ type: 'load', id: 1, slot: 0, module: 'lfo' });
  E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
  E.message({ type: 'order', slots: [0, 1] });
  E.message({ type: 'lfo', slot: 0, hz });
  E.message({ type: 'cables', id: 3, builds: { 0: {}, 1: genius }, cables: [{ from: { build: 0, jack }, to: { build: 1, jack: 'cvAi' } }] });
  const answer = E.posts.filter((m) => m.type === 'cables').pop();
  assert.ok(answer && answer.cables.length === 1 && !answer.dropped.length, `the LFO's ${jack} cable: ${JSON.stringify(answer)}`);
  const volts = [];
  run(E, quanta, () => volts.push(E.cables[0].volts));
  return { E, volts, rec: E.slots.get(0) };
}
const edges = (v, level) => v.filter((x, i) => i > 0 && x >= level && v[i - 1] < level).length;

await check('the LFO has an out for each shape, sine, saw, triangle, square and random, and no unipolar, bipolar or gate out', async () => {
  const { host, rack } = await make();
  const lfo = await rack.addModule('lfo');
  const s = rack.internal.row.find((x) => x.slot === lfo);
  assert.deepEqual(Object.values(s.roles).map((r) => r.id), SHAPES, 'the jacks, in the order of the panel');
  assert.ok(Object.values(s.roles).every((r) => r.signal === 'cv' && r.dir === 'out'), 'each a CV out');
  const panel = host.querySelector('svg[data-module="lfo"]');
  assert.equal(panel.querySelectorAll('g.jack').length, 5, 'five jacks on the panel');
  for (const old of ['out', 'bipolar', 'gate']) assert.ok(!s.roles[old], `no ${old} out`);
  // each shape's out carries it: a CV of 0 to 10 V
  const hz = 4, q = 1500; // 4 s at 4 Hz: 16 cycles
  const m = Object.fromEntries(SHAPES.map((k) => [k, measure(k, hz, q).volts]));
  for (const k of SHAPES) {
    assert.ok(m[k].every((x) => x >= -1e-9 && x <= 10 + 1e-9), `${k}: outside 0..10 V`);
    near(Math.min(...m[k]), 0, k === 'random' ? 10 : 0.2, `${k}: lowest`);
    if (k !== 'random') near(Math.max(...m[k]), 10, 0.2, `${k}: highest`);
  }
  // sine: the raised cosine; its mean the middle, its steepest at the middle crossings
  near(m.sine.reduce((a, b) => a + b) / q, 5, 0.1, 'sine: mean');
  near(m.sine[0], 0, 0.1, 'sine: starts low');
  assert.ok(new Set(m.sine.map((x) => x.toFixed(2))).size > 100, 'sine: a curve');
  // saw: rises, one fall a cycle
  near(m.saw.filter((x, i) => i && x < m.saw[i - 1]).length, 16, 1, 'saw: falls (one a cycle)');
  assert.ok(m.saw.every((x, i) => !i || x >= m.saw[i - 1] || x < 0.5), 'saw: only rises between its falls');
  // triangle: up and down, one peak a cycle, its rise as long as its fall
  near(edges(m.triangle, 9.5), 16, 1, 'triangle: peaks');
  near(m.triangle.filter((x, i) => i && x > m.triangle[i - 1]).length / q, 0.5, 0.03, 'triangle: the share rising');
  // square: 0 or 10 V, high for half a cycle
  assert.ok(m.square.every((x) => x === 0 || x === 10), 'square: 0 or 10 V');
  near(m.square.filter((x) => x === 10).length / q, 0.5, 0.03, 'square: high half the time');
  near(edges(m.square, 5), 16, 1, 'square: rising edges');
  // the outs differ: two shapes are never the same signal
  for (const [i, a] of SHAPES.entries()) for (const b of SHAPES.slice(i + 1)) assert.notDeepEqual(m[a], m[b], `${a} and ${b} are the same`);
});

await check('the Random out moves smoothly between random points, reaching each at the LFO\'s speed', async () => {
  const hz = 2, quanta = 1500; // 4 s: 8 cycles, 8 points
  const { volts: v } = measure('random', hz, quanta);
  const steps = v.slice(1).map((x, i) => Math.abs(x - v[i]));
  // continuous: no step between two quanta beyond the cosine's steepest slope (pi / 2 of the point's distance in a cycle, 10 V at most)
  const perQuantum = (hz * QUANTUM / 48000) * (Math.PI / 2) * 10;
  assert.ok(Math.max(...steps) <= perQuantum + 1e-6, `a jump of ${Math.max(...steps)} V between two quanta (at most ${perQuantum.toFixed(3)})`);
  // moving: many distinct values, not held steps
  assert.ok(new Set(v.map((x) => x.toFixed(4))).size > quanta * 0.5, 'the Random out holds its values');
  // each cycle reaches its target: the value at the start of a cycle is the one before ended at (no step at the wrap)
  const cycle = Math.round(48000 / hz / QUANTUM);
  const ends = [];
  for (let c = 1; c * cycle < quanta; c++) ends.push([v[c * cycle - 1], v[c * cycle]]);
  for (const [a, b] of ends) near(a, b, perQuantum + 0.01, 'the value across a cycle boundary');
  // and it does move between points: the cycles' end values differ
  assert.ok(new Set(ends.map(([, b]) => b.toFixed(2))).size > 3, 'the points do not change');
});

await check('an older rack\'s cables on the LFO\'s unipolar, bipolar and gate outs load on the out of its shape, the gate on the square', async () => {
  const { rack } = await make(link('v=2&rack=Genius&lfo=saw:2&cables=l.out-0.cvAi.0,l.bipolar-0.cvBi.1,l.gate-0.g1i.2'));
  assert.deepEqual(rack.internal.cables.map((c) => c.from.jack), ['saw', 'saw', 'square'], 'the old outs');
  assert.deepEqual(rack.state().lfos, [{ hz: 2 }], 'the speed kept, no shape');
  assert.match(formatRack(rack.state(), DEVICES), /&lfo=2(&|$)/, 'written as its speed');
  await rack.destroy();
  // a file with a shape and an old out
  const { validate } = await import(path.join(RACK, 'rack-state.js'));
  const { DEVICES: D } = await import(path.join(RACK, 'devices.js'));
  const v = validate({ devices: [{ device: 'Genius', patch: null }], lfos: [{ shape: 'triangle', hz: 1 }], cables: [{ from: { dev: 'lfo', jack: 'out' }, to: { dev: 0, jack: 'cvAi' }, color: 0 }] }, D, [], {});
  assert.deepEqual(v.state.cables.map((c) => c.from.jack), ['triangle'], JSON.stringify(v.notes));
  // a new link: the speed alone
  const w = await make(link('v=2&rack=Genius&lfo=0.25,4&cables=l1.random-0.cvAi.0'));
  assert.deepEqual(w.rack.state().lfos, [{ hz: 0.25 }, { hz: 4 }]);
  const lfos = w.rack.slots().filter((x) => x.kind === 'lfo');
  assert.deepEqual(w.rack.internal.cables.map((c) => [c.from.build, c.from.jack]), [[lfos[1].slot, 'random']], 'the second LFO\'s random out');
  await w.rack.destroy();
});

// ---------------------------------------------------------------- the LFO's panel

await check('the LFO\'s tap tempo button, on its panel, sets the speed from the time between taps', async () => {
  const { host, rack } = await make();
  const lfo = await rack.addModule('lfo');
  const E = await start(rack);
  // the row is drawn again as the rack starts: the button is found when it is tapped
  const tap = () => host.querySelector('g[data-act="tap"]').dispatchEvent(new Event('click'));
  assert.ok(host.querySelector('svg[data-module="lfo"] g[data-act="tap"]'), 'the LFO\'s panel has a tap button');
  assert.ok(!host.querySelector('.rack-head button[data-act="tap"]'), 'none in its header');
  const hzOf = () => rack.state().lfos[0].hz;
  assert.equal(hzOf(), 0.5, 'the default speed');
  clock = 10000;
  tap();
  assert.equal(hzOf(), 0.5, 'one tap only starts the count');
  clock += 500; tap();
  assert.equal(hzOf(), 2, 'two taps 500 ms apart: 2 Hz');
  assert.equal(E.slots.get(lfo).hz, 2, 'the worklet has the new speed');
  clock += 250; tap(); clock += 250; tap();
  near(hzOf(), 3, 0.01, 'taps 500, 250 and 250 ms apart: the average, 3 Hz'); // 3 intervals in 1000 ms
  // the LFO runs at it: a rising edge of the square out a cycle
  let edgeCount = 0, was = false;
  run(E, 1500, () => { const hi = E.slots.get(lfo).values.square === 1; if (hi && !was) edgeCount++; was = hi; });
  near(edgeCount, 12, 1, 'square edges in 4 s at 3 Hz');
  // a gap starts the count again
  clock += 6000; tap();
  near(hzOf(), 3, 0.01, 'after a long gap one tap changes nothing');
  clock += 1000; tap();
  assert.equal(hzOf(), 1, 'then two taps 1 s apart: 1 Hz');
  // the range holds: taps 10 ms apart are 20 Hz at most
  clock += 10; tap();
  assert.ok(hzOf() <= 20, 'at most 20 Hz');
  // the fader follows the speed
  const fader = host.querySelector('g[data-act="speed"]');
  assert.equal(fader.getAttribute('aria-valuenow'), String(Math.round(1000 * Math.log(hzOf() / 0.01) / Math.log(20 / 0.01))), 'the speed fader follows');
  await rack.destroy();
});

// ---------------------------------------------------------------- the keyboard

await check('the keyboard has one MIDI socket, drawn as USB-C and labelled MIDI, in place of A and B', async () => {
  const { host, rack } = await make(link('v=2&rack=Witch:Synthetic_Rack_Gain'));
  const kb = await rack.addModule('keyboard');
  const s = rack.internal.row.find((x) => x.slot === kb);
  const midi = Object.values(s.roles).filter((r) => r.signal === 'midi');
  assert.deepEqual(midi.map((r) => [r.id, r.name, r.dir]), [['midi', 'MIDI', 'out']], 'one MIDI jack');
  const panel = host.querySelector('svg[data-module="keyboard"]');
  assert.equal(panel.querySelectorAll('g.jack.usb').length, 1, 'one USB socket on the panel');
  assert.equal(panel.querySelectorAll('.usb-shell').length, 1, 'one socket drawn');
  const shell = panel.querySelector('.usb-shell');
  assert.ok(+shell.getAttribute('rx') >= +shell.getAttribute('height') / 2 - 1e-9, 'a USB-C shell is rounded at its ends');
  assert.ok(panel.querySelectorAll('text.mod-label').some((t) => t.textContent === 'MIDI'), 'labelled MIDI');
  assert.equal(panel.querySelectorAll('text.mod-label').filter((t) => /^MIDI [AB]$/.test(t.textContent)).length, 0, 'no MIDI A or B label');
  await rack.destroy();
});

await check('a saved rack or link with cables on the keyboard\'s MIDI A or B loads with them on its one MIDI socket', async () => {
  for (const old of ['A', 'B']) {
    const { rack } = await make(link(`v=2&rack=Genius&keys=0:100&cables=k.${old}-0.usbB.0`));
    const [k] = rack.internal.cables;
    assert.ok(k && k.from.jack === 'midi' && k.to.jack === 'usbB', `the link's cable on ${old}: ${JSON.stringify(rack.internal.cables.map((c) => [c.from.jack, c.to.jack]))}`);
    // saved: the file's cables name the jack as the old rack did
    const state = { devices: [{ device: 'Genius', patch: null }], keyboards: [{ octave: 0, velocity: 100 }],
      cables: [{ from: { dev: 'keyboard', jack: old }, to: { dev: 0, jack: 'usbB' }, color: 0 }] };
    const { validate } = await import(path.join(RACK, 'rack-state.js'));
    const { DEVICES: D } = await import(path.join(RACK, 'devices.js'));
    const v = validate(state, D, [], {});
    assert.deepEqual(v.state.cables.map((c) => [c.from.dev, c.from.jack, c.to.jack]), [['keyboard', 'midi', 'usbB']], `the file's cable on ${old}: ${JSON.stringify(v.notes)}`);
    // its notes still reach the cable: a key played queues its note on the device's MIDI
    await rack.destroy();
  }
  // both A and B cables to the one socket become one cable
  const { rack } = await make(link('v=2&rack=Genius&keys=0:100&cables=k.A-0.usbB.0,k.B-0.usbB.1'));
  assert.equal(rack.internal.cables.length, 1, 'cables on A and B to one socket are one cable');
  await rack.destroy();
});

await check('the keyboard\'s MIDI socket carries its notes, to a device', async () => {
  const E = newWorklet();
  E.message({ type: 'load', id: 1, slot: 0, module: 'keyboard' });
  E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
  E.message({ type: 'order', slots: [0, 1] });
  const spec = genius;
  E.message({ type: 'cables', id: 3, builds: { 0: {}, 1: spec }, cables: [{ from: { build: 0, jack: 'midi' }, to: { build: 1, jack: 'midi1' } }] });
  E.message({ type: 'midi', slot: 0, status: 0x90, d1: 64, d2: 90 });
  assert.deepEqual(JSON.stringify(E.slots.get(1).midi.slice()), JSON.stringify([0x90, 64, 90]));
  // the old jacks are gone
  E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: spec }, cables: [{ from: { build: 0, jack: 'A' }, to: { build: 1, jack: 'midi1' } }] });
  const answer = E.posts.filter((m) => m.type === 'cables').pop();
  assert.equal(answer.cables.length, 0, 'a cable from A is dropped');
});

await check('the keyboard\'s audio outs turn velocity into level with OwlProgram\'s default velocity curve', async () => {
  const B = 0.00803821, Mm = 0.00781072;
  for (const jack of ['saw', 'sine', 'square']) {
    const E = newWorklet();
    E.message({ type: 'load', id: 1, slot: 0, module: 'keyboard' });
    E.message({ type: 'load', id: 2, slot: 1, module: 'speaker' });
    E.message({ type: 'order', slots: [0, 1] });
    E.message({ type: 'cables', id: 3, builds: { 0: {}, 1: {} }, cables: [{ from: { build: 0, jack }, to: { build: 1, jack: 'inL' } }] });
    const peaks = [];
    for (const v of [1, 20, 40, 64, 90, 127]) {
      E.message({ type: 'midi', slot: 0, status: 0x80, d1: 69, d2: 0 });
      run(E, 20);
      E.message({ type: 'midi', slot: 0, status: 0x90, d1: 69, d2: v });
      let pk = 0;
      run(E, 100, () => { for (const x of E.slots.get(1).buf[0]) pk = Math.max(pk, Math.abs(x)); });
      const gain = (Mm * v + B) ** 2;
      peaks.push([v, pk, gain]);
      // the peak is the key's level (-6 dBFS) times the curve's gain; a saw or square's polyBLEP overshoots a little
      near(pk / 0.5, gain, 0.02 + 0.06 * gain, `${jack} at velocity ${v}: level ${pk / 0.5}, the curve's ${gain}`);
    }
    // and not linear: velocity 64 is a quarter of full level, not a half
    const half = peaks.find(([v]) => v === 64);
    assert.ok(half[1] / peaks.at(-1)[1] < 0.3, `${jack}: velocity 64 is ${half[1] / peaks.at(-1)[1]} of full level`);
  }
});

await check('the keyboard header meter follows its output level', async () => {
  const { host, rack } = await make();
  const kb = await rack.addModule('keyboard');
  const E = await start(rack);
  const s = rack.internal.row.find((x) => x.slot === kb);
  assert.equal(s.meters.length, 2, 'the keyboard header has its meter');
  const width = (i = 0) => parseFloat(s.meters[i].style.width);
  const db = (x) => 20 * Math.log10(x);
  const wOf = (level) => Math.max(0, Math.min(100, (db(level) + 60) / 60 * 100));
  run(E, 100);
  assert.equal(width(), 0, 'no note: the meter is empty');
  // a note held, no audio cable on any out: the meter shows the output level it would have
  const gainOf = (v) => (0.00781072 * v + 0.00803821) ** 2;
  rack.internal.api.key(kb, 9, true);
  run(E, 100);
  near(width(), wOf(0.5 * gainOf(s.velocity)), 0.5, `the meter at velocity ${s.velocity}`);
  assert.ok(width() > 0 && width() < 100, 'a level, not a lit lamp');
  rack.internal.api.key(kb, 9, false);
  run(E, 100);
  assert.equal(width(), 0, 'the note let go: the meter falls to empty');
  // a softer note: a lower level
  const loud = wOf(0.5 * gainOf(100));
  s.velocity = 40;
  rack.internal.api.key(kb, 9, true);
  run(E, 100);
  near(width(), wOf(0.5 * gainOf(40)), 0.5, 'the meter at velocity 40');
  assert.ok(width() < loud - 10, `velocity 40 (${width()}%) is well below velocity 100 (${loud}%)`);
  assert.match(host.querySelector('.head-meter').getAttribute('title'), /level of its audio outputs/);
  await rack.destroy();
});

await check('the keyboard\'s CV out is the pitch of the note played at 1 V/octave, on the sequencer\'s scale, and its gate out is high while a key is held', async () => {
  const { rack } = await make(link('v=2&rack=Genius&keys=0:100&cables=k.cv-0.cvAi.0,k.gate-0.g1i.1'));
  assert.deepEqual(rack.internal.cables.map((c) => [c.from.jack, c.to.jack]), [['cv', 'cvAi'], ['gate', 'g1i']], 'both outs patched');
  const E = await start(rack);
  const kb = rack.internal.row.find((x) => x.kind === 'keyboard').slot;
  const [cv, gate] = E.cables;
  const key = (i, on) => { rack.internal.api.key(kb, i, on); run(E, 4); };
  run(E, 4);
  assert.deepEqual([cv.volts, gate.volts], [0, 0], 'no key: 0 V, the gate low');
  // the keyboard's lowest key is C4 (MIDI note 60); the scale's 0 V is C2 (MIDI note 36): two octaves, 2 V
  key(0, true);
  near(cv.volts, 2, 1e-9, 'C4: 2 V');
  assert.equal(gate.volts, 5, 'the gate high');
  key(7, true);
  near(cv.volts, 2 + 7 / 12, 1e-9, 'G4 on top of it: the last note played, 2.583 V');
  assert.equal(gate.volts, 5);
  key(7, false);
  near(cv.volts, 2, 1e-9, 'G4 let go: back to the C4 still held');
  assert.equal(gate.volts, 5, 'the gate still high');
  key(0, false);
  assert.equal(gate.volts, 0, 'every key let go: the gate low');
  near(cv.volts, 2, 1e-9, 'the pitch is held');
  key(24, true);
  near(cv.volts, 4, 1e-9, 'the top key, C6: 4 V');
  key(24, false);
  // the octave shift moves it a volt an octave
  rack.internal.api.setOctave(kb, 1);
  key(0, true);
  near(cv.volts, 3, 1e-9, 'an octave up: 3 V');
  key(0, false);
  rack.internal.api.setOctave(kb, -3);
  key(0, true);
  near(cv.volts, 0, 1e-9, 'three octaves down, C1, below the scale: 0 V');
  await rack.destroy();
});

await check('the keyboard\'s CV is the sequencer\'s pitch for the same note, and both gates are 5 V', async () => {
  const E = newWorklet();
  E.message({ type: 'load', id: 1, slot: 0, module: 'keyboard' });
  E.message({ type: 'load', id: 2, slot: 1, module: 'sequencer' });
  E.message({ type: 'load', id: 3, slot: 2, empty: true, name: 'No patch' });
  E.message({ type: 'order', slots: [0, 1, 2] });
  E.message({ type: 'seq', slot: 1, bpm: 60, length: 16, notes: new Array(16).fill(31), gates: new Array(16).fill(true) });
  E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: {}, 2: genius }, cables: [
    { from: { build: 0, jack: 'cv' }, to: { build: 2, jack: 'cvAi' } }, { from: { build: 1, jack: 'pitch' }, to: { build: 2, jack: 'cvBi' } },
    { from: { build: 0, jack: 'gate' }, to: { build: 2, jack: 'g1i' } }, { from: { build: 1, jack: 'gate' }, to: { build: 2, jack: 'g2i' } }] });
  const answer = E.posts.filter((m) => m.type === 'cables').pop();
  assert.equal(answer.cables.length, 4, `four cables: ${JSON.stringify(answer)}`);
  E.message({ type: 'midi', slot: 0, status: 0x90, d1: 36 + 31, d2: 100 });
  run(E, 8);
  const [kcv, scv, kg, sg] = E.cables;
  near(kcv.volts, 31 / 12, 1e-9, 'the keyboard\'s CV for MIDI note 67');
  near(scv.volts, kcv.volts, 1e-9, 'the sequencer\'s pitch for note 31 is the same');
  assert.equal(kg.volts, 5);
  assert.equal(sg.volts, 5);
});

if (failures) { console.log(`rack-modules: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`rack-modules: ok (${checks} checks: the LFO's outs, smooth random, older cables and tap tempo; the keyboard's one USB-C MIDI socket, velocity curve, meter, CV and gate outs)`);
// the rack's audio timers keep node alive
process.exit(0);
