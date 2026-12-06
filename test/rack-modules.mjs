#!/usr/bin/env node
// The rack's LFO and keyboard modules (ci/quick.d/19-rack-modules.sh), in node: the real rack worklet
// (spa/src/rack/owl-worklet.js) and the real rack component (spa/src/rack/rack-component.js, over test/dom-stub.mjs)
// joined by their messages, as the page joins them. No browser, no audio device, no network; a few seconds.
//
// The LFO:
// - three outs: `out`, a unipolar CV of 0 to 10 V, `bipolar`, a CV of -5 to +5 V, and `gate`, high (5 V) for the first
//   half of the cycle: each one's range and shape measured on the cable's volts, for every shape;
// - the Random shape is smooth random: it moves between random points, continuously, reaching each new point as the
//   cycle ends, where it used to hold each value as a step;
// - the header has one scrolling trace for each out in place of a level meter, and each follows the signal;
// - the tap tempo button sets the speed from the time between taps, and the LFO's speed follows.
// The keyboard:
// - one MIDI socket, drawn as USB-C and labelled MIDI, carrying the notes; a saved rack or a link with cables on its old
//   MIDI A or B still loads, the cables on the new socket;
// - its audio outs scale a note's velocity with OwlProgram's default velocity curve, gain = (m * v + b)^2;
// - its header meter follows the level of its audio outs, with no cable on them too.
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
const { createRack, parseRack } = await import(path.join(RACK, 'index.js'));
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
  try { await fn(); } catch (err) { failures++; console.log(`rack-modules: FAIL ${what}: ${err.stack.split('\n').slice(0, 4).join('\n  ')}`); }
};

// ---------------------------------------------------------------- the LFO's outs

const { buildSpec } = await import(path.join(RACK, 'patching.js'));
const { withMappings } = await import(path.join(RACK, 'rack-mapping.js'));
// an empty Genius: CV ins A and B and a gate in 1 to patch the LFO's outs to
const genius = buildSpec('Genius', withMappings({ model: 'No patch', parameters: [], buttons: [], outputs: [] }, ['Genius']));

/** A worklet with an LFO in slot 0 at `hz` and `shape`, its outs patched to an empty Genius's CV in A (unipolar), CV in B
 * (bipolar) and gate in 1; returns it and the cables' volts per quantum, {out, bipolar, gate}, over `quanta`. */
function measure(shape, hz, quanta) {
  const E = newWorklet();
  E.message({ type: 'load', id: 1, slot: 0, module: 'lfo' });
  E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
  E.message({ type: 'order', slots: [0, 1] });
  E.message({ type: 'lfo', slot: 0, hz, shape });
  const to = { out: 'cvAi', bipolar: 'cvBi', gate: 'g1i' };
  E.message({ type: 'cables', id: 3, builds: { 0: {}, 1: genius }, cables: Object.entries(to).map(([jack, j]) => ({ from: { build: 0, jack }, to: { build: 1, jack: j } })) });
  const answer = E.posts.filter((m) => m.type === 'cables').pop();
  assert.ok(answer && answer.cables.length === 3 && !answer.dropped.length, `the LFO's three cables: ${JSON.stringify(answer)}`);
  const volts = { out: [], bipolar: [], gate: [] };
  const at = (jack) => E.cables.findIndex((k) => k.from.jack === jack);
  const idx = Object.fromEntries(Object.keys(to).map((j) => [j, at(j)]));
  run(E, quanta, () => { for (const j of Object.keys(to)) volts[j].push(E.cables[idx[j]].volts); });
  return { E, volts, rec: E.slots.get(0) };
}

await check('the LFO has three outs: unipolar 0 to 10 V, bipolar -5 to +5 V and a gate, and the old Out is the unipolar', async () => {
  const { volts } = measure('sine', 2, 1500);
  near(Math.min(...volts.out), 0, 0.05, "the unipolar out's lowest");
  near(Math.max(...volts.out), 10, 0.05, "the unipolar out's highest");
  near(Math.min(...volts.bipolar), -5, 0.05, "the bipolar out's lowest");
  near(Math.max(...volts.bipolar), 5, 0.05, "the bipolar out's highest");
  assert.deepEqual([...new Set(volts.gate)].sort(), [0, 5], "the gate's levels");
});

await check('the three outs follow each shape: unipolar 0..10 V, bipolar the same less 5 V, gate high for the first half', async () => {
  for (const shape of ['sine', 'triangle', 'saw', 'square', 'random']) {
    const { volts } = measure(shape, 4, 1500); // 4 s at 4 Hz
    near(Math.min(...volts.out), 0, shape === 'random' ? 10 : 0.2, `${shape}: unipolar lowest`);
    if (shape !== 'random') near(Math.max(...volts.out), 10, 0.2, `${shape}: unipolar highest`);
    volts.out.forEach((x, i) => { assert.ok(x >= -1e-9 && x <= 10 + 1e-9, `${shape}: unipolar ${x} outside 0..10`); near(volts.bipolar[i], x - 5, 1e-9, `${shape}: bipolar`); });
    assert.ok(volts.gate.every((x) => x === 0 || x === 5), `${shape}: the gate is not 0 or 5 V`);
    const high = volts.gate.filter((x) => x === 5).length / volts.gate.length;
    near(high, 0.5, 0.03, `${shape}: the gate's high share`);
    // one rising edge a cycle
    const edges = volts.gate.filter((x, i) => x === 5 && i > 0 && volts.gate[i - 1] === 0).length;
    near(edges, 16, 1, `${shape}: gate edges in 4 s at 4 Hz`);
    if (shape === 'square') assert.ok(volts.out.every((x) => x === 0 || x === 10), 'square: the unipolar out is 0 or 10 V');
    if (shape === 'saw') near(volts.out.filter((x, i) => i && x < volts.out[i - 1]).length, 16, 1, 'saw: its falls (one a cycle)');
  }
});

await check('the Random shape moves smoothly between random points, reaching each at the LFO\'s speed', async () => {
  const hz = 2, quanta = 1500; // 4 s: 8 cycles, 8 points
  const { volts, rec } = measure('random', hz, quanta);
  const v = volts.out, steps = v.slice(1).map((x, i) => Math.abs(x - v[i]));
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
  assert.ok(rec.from !== undefined);
});

// ---------------------------------------------------------------- the LFO's header

const traceOf = (host) => host.querySelectorAll('svg.head-trace path[data-out]');
const pointsOf = (path_) => (path_.getAttribute('d').match(/[ML]/g) || []).length;
const lastY = (path_) => +path_.getAttribute('d').split(' ').pop().split(',')[1];

await check('the LFO header has a trace for each out, not a meter, and each follows the signal', async () => {
  const { host, rack } = await make();
  const lfo = await rack.addModule('lfo');
  const head = host.querySelectorAll('.rack-head').find((h) => h.querySelector('select[data-act="shape"]'));
  assert.ok(head, 'the LFO has a header');
  assert.equal(head.querySelectorAll('.meter').length, 0, 'the LFO header still has a level meter');
  assert.deepEqual(traceOf(head).map((p) => p.getAttribute('data-out')), ['out', 'bipolar', 'gate'], 'one trace for each out');
  const E = await start(rack);
  // a square LFO at 1 Hz: the traces' last points follow the signal as it goes high and low
  const row = (r) => r.internal.row.find((s) => s.slot === lfo);
  const s = row(rack);
  s.shape = 'square'; s.hz = 1;
  E.message({ type: 'lfo', slot: lfo, hz: 1, shape: 'square' });
  const seen = { out: new Set(), bipolar: new Set(), gate: new Set() };
  const hold = [];
  for (let i = 0; i < 400; i++) { // 1.07 s
    run(E, 1);
    const [pOut, pBi, pGate] = traceOf(head);
    if (i % 19 === 18) {
      hold.push({ ph: E.slots.get(lfo).ph, y: [pOut, pBi, pGate].map(lastY) });
      for (const [k, p] of Object.entries({ out: pOut, bipolar: pBi, gate: pGate })) seen[k].add(lastY(p).toFixed(2));
    }
  }
  const [pOut, pBi, pGate] = traceOf(head);
  for (const p of [pOut, pBi, pGate]) assert.ok(pointsOf(p) > 300, `a trace of ${pointsOf(p)} points`);
  // the rows of the SVG: unipolar y 1..9, bipolar 11..19, gate 21..29; high at the top of each row, low at the bottom
  assert.deepEqual([...seen.out].sort(), ['1.00', '9.00'], 'the unipolar trace is high and low');
  assert.deepEqual([...seen.bipolar].sort(), ['11.00', '19.00'], 'the bipolar trace is high and low');
  assert.deepEqual([...seen.gate].sort(), ['21.00', '29.00'], 'the gate trace is high and low');
  // the three move together: unipolar and gate high at the same time, the bipolar the same as the unipolar
  for (const { ph, y } of hold) {
    const hi = ph < 0.5 || ph >= 1;
    assert.ok(Math.abs(y[0] - (hi ? 1 : 9)) < 1.0 || Math.abs(ph - 0.5) < 0.1 || ph < 0.1, `the unipolar trace's end ${y[0]} at phase ${ph}`);
  }
  // a sine's trace is a curve: its points take many heights
  s.shape = 'sine';
  E.message({ type: 'lfo', slot: lfo, hz: 2, shape: 'sine' });
  run(E, 600);
  const ys = new Set(traceOf(head)[0].getAttribute('d').split(' ').map((q) => q.split(',')[1]));
  assert.ok(ys.size > 20, `a sine trace with ${ys.size} heights`);
  await rack.stop();
  assert.equal(pointsOf(traceOf(head)[0]), 0, 'stopped: the trace is cleared');
  await rack.destroy();
});

await check('the tap tempo button sets the LFO speed from the time between taps', async () => {
  const { host, rack } = await make();
  const lfo = await rack.addModule('lfo');
  const E = await start(rack);
  // the header is drawn again as the rack starts: the button is found when it is tapped
  const tap = { onclick: () => host.querySelector('button[data-act="tap"]').onclick() };
  assert.ok(host.querySelector('button[data-act="tap"]'), 'the LFO has a tap button');
  const hzOf = () => rack.state().lfos[0].hz;
  assert.equal(hzOf(), 0.5, 'the default speed');
  clock = 10000;
  tap.onclick();
  assert.equal(hzOf(), 0.5, 'one tap only starts the count');
  clock += 500; tap.onclick();
  assert.equal(hzOf(), 2, 'two taps 500 ms apart: 2 Hz');
  assert.equal(E.slots.get(lfo).hz, 2, 'the worklet has the new speed');
  clock += 250; tap.onclick(); clock += 250; tap.onclick();
  near(hzOf(), 3, 0.01, 'taps 500, 250 and 250 ms apart: the average, 3 Hz'); // 3 intervals in 1000 ms
  // the LFO runs at it: one gate a cycle
  let edges = 0, was = false;
  run(E, 1500, () => { const hi = E.slots.get(lfo).high; if (hi && !was) edges++; was = hi; });
  near(edges, 12, 1, 'gate edges in 4 s at 3 Hz');
  // a gap starts the count again
  clock += 6000; tap.onclick();
  near(hzOf(), 3, 0.01, 'after a long gap one tap changes nothing');
  clock += 1000; tap.onclick();
  assert.equal(hzOf(), 1, 'then two taps 1 s apart: 1 Hz');
  // the range holds: taps 10 ms apart are 20 Hz at most, 90 s apart are not taken as one count
  clock += 10; tap.onclick();
  assert.ok(hzOf() <= 20, 'at most 20 Hz');
  assert.equal(host.querySelector('input[data-act="speed"]').value, String(Math.round(1000 * Math.log(hzOf() / 0.01) / Math.log(20 / 0.01))), 'the speed slider follows');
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

if (failures) { console.log(`rack-modules: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`rack-modules: ok (${checks} checks: the LFO's outs, smooth random, traces and tap tempo; the keyboard's one USB-C MIDI socket, velocity curve and meter)`);
// the rack's audio timers keep node alive
process.exit(0);
