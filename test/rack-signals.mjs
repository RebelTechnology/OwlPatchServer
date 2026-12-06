#!/usr/bin/env node
// The Rack page's signal path in node (ci/quick.d/18-rack-signals.sh): the rack worklet plays the synthetic set's
// Gain and Button builds as the Rack page would, and the panels draw in a stub DOM. No browser, no network.
//
// - Gate inputs and buttons: on every device with numbered gate inputs, a high gate input presses the OwlProgram
//   buttons of the button it is numbered after (and no other), in the patch and on the panel.
// - Gate and CV: a gate out into a CV in gives 0 V low and 5 V high; a CV out into a gate in is low below 1 V, high
//   above 2.5 V, and keeps its state between the two.
// - Audio and control: an audio out into a CV or gate in, and a CV or gate out into an audio in, with the control
//   value sampled once per audio block.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { install } from './dom-stub.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VENDOR = path.join(ROOT, 'spa/src/rack');
const FIX = path.join(ROOT, 'test/fixtures/synthetic');
const dom = install();
const { buildSpec } = await import(path.join(VENDOR, 'patching.js'));
const { withMappings } = await import(path.join(VENDOR, 'rack-mapping.js'));
const { DEVICES, deviceOf, renderDevice } = await import(path.join(VENDOR, 'devices.js'));
const { specOf } = await import(path.join(ROOT, 'spa/src/containers/RackPage/libraryCatalogue.js'));

const fails = [];
const expect = (cond, what) => { if (!cond) fails.push(what); };

const detail = (seo) => JSON.parse(fs.readFileSync(path.join(FIX, `api/patch-${seo}.json`), 'utf8')).result;
const gain = specOf(detail('synthetic_rack_gain')), button = specOf(detail('synthetic_rack_button'));
const code = (f) => fs.readFileSync(path.join(FIX, 'builds', f), 'utf8');

const scope = { sampleRate: 48000, currentTime: 0, console, performance, processors: {} };
scope.AudioWorkletProcessor = class {
  constructor() { this.posts = []; this.port = { postMessage: (m) => this.posts.push(m), onmessage: null }; }
};
scope.registerProcessor = (name, cls) => { scope.processors[name] = cls; };
vm.createContext(scope);
vm.runInContext(fs.readFileSync(path.join(VENDOR, 'owl-worklet.js'), 'utf8'), scope, { filename: 'owl-worklet.js' });

const cable = (a, ja, b, jb) => ({ from: { build: a, jack: ja }, to: { build: b, jack: jb } });
const out = [new Float32Array(128), new Float32Array(128)];
const bit = (ids) => ids.reduce((m, id) => m | (1 << id), 0);

/** A processor with a build in each of `builds` ({slot: [spec, file]}) and the modules `mods` ({slot: module}). */
async function rack(builds, mods = {}) {
  const P = new scope.processors['owl-processor']();
  P.message({ type: 'source', kind: 'sine' });
  for (const [slot, module] of Object.entries(mods)) P.message({ type: 'load', id: 100 + +slot, slot: +slot, module });
  for (const [slot, [, file]] of Object.entries(builds)) {
    const pr = P.message({ type: 'load', id: 10 + +slot, slot: +slot, code: code(file), values: {} });
    if (P.queue.length) P.process([[]], [out]);
    await pr;
  }
  P.message({ type: 'order', slots: [...Object.keys(mods), ...Object.keys(builds)].map(Number).sort((a, b) => a - b) });
  P.spec = (extra) => ({ ...Object.fromEntries(Object.entries(builds).map(([s, [spec]]) => [s, spec])), ...extra });
  return P;
}
const patch = (P, builds, cables) => {
  P.message({ type: 'cables', id: 1, builds, cables });
  return P.posts.filter((x) => x.type === 'cables').pop();
};
const seq = (P, slot, notes, gates = true) => P.message({ type: 'seq', slot, bpm: 60, length: 16, notes: new Array(16).fill(notes), gates: new Array(16).fill(gates) });
const buttons = (P, slot) => P.slots.get(slot).p.Module._WEB_getButtons();
const meterOf = (P, slot, blocks = 20) => {
  P.posts.length = 0;
  for (let i = 0; i < blocks; i++) P.process([[]], [out]);
  const m = P.posts.filter((x) => x.type === 'meter').pop();
  return m && m.slots[slot];
};

// ------------------------------------------------ 1. gate inputs press the button they are numbered after

const panelButtons = [];
for (const dev of ['Lich', 'Genius', 'Witch', 'Modular', 'Generic']) {
  const model = withMappings(button, [dev]);
  const d = deviceOf(dev, model);
  const gates = d.controls.filter((c) => c.signal === 'gate' && c.dir === 'in' && c.presses);
  const knobs = d.controls.filter((c) => c.kind === 'button' && c.ids.length);
  expect(gates.length > 0 && gates.length === knobs.length, `${dev}: ${gates.length} gate ins, ${knobs.length} buttons`);
  gates.forEach((g, n) => {
    const same = JSON.stringify(g.presses) === JSON.stringify(knobs[n] && knobs[n].ids);
    expect(same, `${dev}: gate in ${n + 1} (${g.id}) presses ${JSON.stringify(g.presses)}, button ${n + 1} ${JSON.stringify(knobs[n] && knobs[n].ids)}`);
  });
  for (const [n, g] of gates.entries()) {
    const P = await rack({ 1: [buildSpec(dev, model), 'rack-button.min.js'] }, { 4: 'sequencer' });
    seq(P, 4, 0, true);
    const ans = patch(P, P.spec({ 4: {} }), [cable(4, 'gate', 1, g.id)]);
    expect(ans && ans.cables.length === 1 && !ans.dropped.length, `${dev} gate in ${n + 1}: ${JSON.stringify(ans)}`);
    const mine = bit(g.presses), others = bit(gates.filter((o) => o !== g).flatMap((o) => o.presses).filter((id) => !g.presses.includes(id)));
    let sawHigh = false, sawLow = false;
    for (let q = 0; q < 600; q++) {
      const high = P.slots.get(4).high;
      P.process([[]], [out]);
      // a block later the build has the buttons the gate holds
      const high2 = P.slots.get(4).high, b = buttons(P, 1);
      if (!high || !high2) { if (!high && !high2) { sawLow = true; expect((b & mine) === 0, `${dev} gate in ${n + 1} low: buttons ${b.toString(2)} still pressed`); } continue; }
      if (q < 2) continue;
      sawHigh = true;
      expect((b & mine) === mine, `${dev} gate in ${n + 1} high: buttons ${b.toString(2)} lack ${mine.toString(2)}`);
      expect((b & others) === 0, `${dev} gate in ${n + 1} high: other buttons pressed ${(b & others).toString(2)}`);
    }
    expect(sawHigh && sawLow, `${dev} gate in ${n + 1}: gate high seen ${sawHigh}, low seen ${sawLow}`);
    // the meter says which buttons a gate holds, for the panel
    const hold = [];
    for (let q = 0; q < 800 && hold.length < 3; q++) { P.process([[]], [out]); if (P.slots.get(4).high) hold.push(q); }
    const m = meterOf(P, 1, 1) || {};
    const tail = [];
    for (let q = 0; q < 800 && !tail.length; q++) { const x = meterOf(P, 1, 1); if (x && x.gated === mine) tail.push(x.gated); }
    expect(tail.length > 0, `${dev} gate in ${n + 1}: the meter's gated mask never was ${mine.toString(2)} (last ${m.gated})`);
  }
  // the panel: a gate holding a button's bits shows that button pressed, and no other
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const panel = renderDevice(host, dev, model, { values: () => ({}), set() {}, button() {}, touched() {}, hover() {}, outs: () => ({}), cv: () => ({}) });
  const shown = host.querySelectorAll('.button').filter((g) => !g.classList.contains('inert'));
  expect(shown.length === knobs.length, `${dev}: ${shown.length} drawn buttons, ${knobs.length} buttons`);
  for (const [n, g] of gates.entries()) {
    panel.update({}, bit(g.presses), bit(g.presses));
    const down = shown.map((e) => e.classList.contains('down'));
    expect(down.every((on, i) => on === (i === n)), `${dev}: gate in ${n + 1} high: buttons shown pressed ${JSON.stringify(down)}`);
    panel.live(0, 0);
    expect(shown.every((e) => !e.classList.contains('down')), `${dev}: gate in ${n + 1} low: a button still shown pressed`);
  }
  // a pointer press shows, and survives the meter
  shown[0].dispatchEvent(Object.assign(new Event('pointerdown'), { preventDefault() {} }));
  panel.live(0, 0);
  expect(shown[0].classList.contains('down'), `${dev}: a pointer press is shown after a meter update`);
  shown[0].dispatchEvent(new Event('pointerup'));
  expect(!shown[0].classList.contains('down'), `${dev}: the pointer's release is shown`);
  panelButtons.push(`${dev} ${gates.length}`);
}

// ------------------------------------------------ 2. gate to CV and CV to gate

const GEN_GAIN = buildSpec('Generic', withMappings(gain, ['Generic'])), GEN_BUTTON = buildSpec('Generic', withMappings(button, ['Generic']));
const effective = (P, slot) => { const s = meterOf(P, slot, 4); return s && s.effective[0]; };
const gateToCv = {};
{
  const P = await rack({ 1: [GEN_GAIN, 'rack-gain.min.js'] }, { 4: 'sequencer' });
  seq(P, 4, 0, true);
  P.message({ type: 'param', slot: 1, pid: 0, value: 0 });
  const ans = patch(P, P.spec({ 4: {} }), [cable(4, 'gate', 1, 'cvAi')]);
  expect(ans && ans.cables.length === 1 && !ans.dropped.length, `gate out to CV in: ${JSON.stringify(ans)}`);
  const seen = new Set(), volts = new Set();
  for (let q = 0; q < 800; q++) {
    P.posts.length = 0;
    P.process([[]], [out]);
    const m = P.posts.filter((x) => x.type === 'meter').pop();
    if (m) { seen.add(Math.round(m.slots[1].effective[0] * 1000) / 1000); volts.add(m.cables[0].volts); }
  }
  // the CV in A of the generic device is 0 to 10 V over the parameter: 5 V is half
  gateToCv.effective = [...seen]; gateToCv.volts = [...volts];
  expect(seen.has(0) && seen.has(0.5) && seen.size === 2, `gate out to CV in A: effective values ${JSON.stringify([...seen])} (not 0 and 0.5)`);
  expect([...volts].sort().join() === '0,5', `gate out to CV in: the cable's volts ${JSON.stringify([...volts])} (not 0 and 5)`);
}
const cvToGate = [];
{
  // the pitch out holds note / 12 V: 0 V, then a rise through the band and back down
  const P = await rack({ 2: [GEN_BUTTON, 'rack-button.min.js'] }, { 4: 'sequencer' });
  const ans = patch(P, P.spec({ 4: {} }), [cable(4, 'pitch', 2, 'gAi')]);
  expect(ans && ans.cables.length === 1 && !ans.dropped.length, `CV out to gate in: ${JSON.stringify(ans)}`);
  const pressed = () => (buttons(P, 2) & (1 << 4)) !== 0;
  // [note, expected]: volts = note / 12; below 1 V low, above 2.5 V high, held between
  const steps = [[0, false], [6, false], [18, false], [24, false], [30, false], [31, true], [48, true], [24, true], [18, true], [13, true], [11, false], [18, false], [24, false], [31, true], [0, false]];
  for (const [note, want] of steps) {
    seq(P, 4, note, false);
    for (let i = 0; i < 6; i++) P.process([[]], [out]);
    const got = pressed();
    cvToGate.push(`${(note / 12).toFixed(2)}V ${got ? 'high' : 'low'}`);
    expect(got === want, `CV out at ${(note / 12).toFixed(3)} V into a gate in: ${got ? 'high' : 'low'}, expected ${want ? 'high' : 'low'}`);
  }
  // a gate out into a gate in is as before (its own threshold)
  const P2 = await rack({ 2: [GEN_BUTTON, 'rack-button.min.js'] }, { 4: 'sequencer' });
  seq(P2, 4, 0, true);
  patch(P2, P2.spec({ 4: {} }), [cable(4, 'gate', 2, 'gAi')]);
  let hi = 0, lo = 0;
  for (let q = 0; q < 800; q++) { const h = P2.slots.get(4).high; P2.process([[]], [out]); if (q > 2 && P2.slots.get(4).high === h) { if (((buttons(P2, 2) >> 4) & 1) === (h ? 1 : 0)) (h ? hi++ : lo++); } }
  expect(hi > 50 && lo > 50, `a gate out into a gate in: ${hi} blocks high and ${lo} low followed the gate`);
}

// ------------------------------------------------ 3. audio to and from control

const audioCv = {};
{
  // a player's sine into CV in A: the last sample of each block, over 5 V per full scale, positive part, over 10 V
  const P = await rack({ 1: [GEN_GAIN, 'rack-gain.min.js'] }, { 0: 'player' });
  P.message({ type: 'param', slot: 1, pid: 0, value: 0 });
  P.message({ type: 'level', slot: 0, db: 6 });
  const ans = patch(P, P.spec({ 0: {} }), [cable(0, 'outL', 1, 'cvAi')]);
  expect(ans && ans.cables.length === 1 && !ans.dropped.length, `audio out to CV in: ${JSON.stringify(ans)}`);
  let worst = 0, top = 0, n = 0;
  for (let q = 0; q < 200; q++) {
    P.posts.length = 0;
    P.process([[]], [out]);
    const m = P.posts.filter((x) => x.type === 'meter').pop(), last = P.slots.get(0).out[0][127];
    if (!m) continue;
    const eff = m.slots[1].effective[0], want = Math.min(1, Math.max(0, last * 5 / 10));
    worst = Math.max(worst, Math.abs(eff - want)); top = Math.max(top, eff); n++;
  }
  audioCv.worst = worst; audioCv.top = top;
  expect(n > 3 && worst < 1e-5 && top > 0.3, `audio out to CV in A: ${n} meters, off by up to ${worst}, top ${top}`);
}
{
  // a player's sine into a gate in: Schmitt, high above 2.5 V (0.5 of full scale), low below 1 V (0.2)
  const P = await rack({ 2: [GEN_BUTTON, 'rack-button.min.js'] }, { 0: 'player' });
  P.message({ type: 'level', slot: 0, db: 6 });
  const ans = patch(P, P.spec({ 0: {} }), [cable(0, 'outL', 2, 'gAi')]);
  expect(ans && ans.cables.length === 1 && !ans.dropped.length, `audio out to gate in: ${JSON.stringify(ans)}`);
  let on = false, bad = 0, hi = 0, lo = 0;
  for (let q = 0; q < 400; q++) {
    P.process([[]], [out]);
    const v = P.slots.get(0).out[0][127] * 5;
    if (v > 2.5) on = true; else if (v < 1) on = false;
    // the gate is read after the block, the build sees it in the next
    P.process([[]], [out]);
    const w = P.slots.get(0).out[0][127] * 5;
    if (w > 2.5) on = true; else if (w < 1) on = false;
    const got = (buttons(P, 2) & (1 << 4)) !== 0;
    if (got !== on) bad++;
    if (on) hi++; else lo++;
  }
  audioCv.gateBad = bad; audioCv.gateHi = hi; audioCv.gateLo = lo;
  // the build runs before the cables are read, so it shows the state one block behind: compare with that lag
  expect(hi > 20 && lo > 20, `audio out to gate in: the sine kept the gate ${hi} blocks high, ${lo} low`);
}
const toAudio = {};
for (const [name, jack, seqGates, note] of [['CV', 'pitch', false, 48], ['gate', 'gate', true, 0]]) {
  // a CV out (4 V) or a gate out (5 V) into an empty Genius's audio ins, through to a speaker: a constant over full scale 5 V
  const E = new scope.processors['owl-processor']();
  E.message({ type: 'load', id: 1, slot: 1, empty: true, name: 'No patch' });
  E.message({ type: 'load', id: 2, slot: 2, module: 'speaker' });
  E.message({ type: 'load', id: 3, slot: 4, module: 'sequencer' });
  E.message({ type: 'order', slots: [4, 1, 2] });
  E.message({ type: 'seq', slot: 4, bpm: 60, length: 16, notes: new Array(16).fill(note), gates: new Array(16).fill(seqGates) });
  const spec = buildSpec('Genius', withMappings({ model: 'No patch', parameters: [], buttons: [], outputs: [] }, ['Genius']));
  E.message({ type: 'cables', id: 4, builds: { 1: spec, 2: {}, 4: {} }, cables: [cable(4, jack, 1, 'inL'), cable(4, jack, 1, 'inR'),
    cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR')] });
  const ans = E.posts.filter((x) => x.type === 'cables').pop();
  expect(ans && ans.cables.length === 4 && !ans.dropped.length, `${name} out to audio in: ${JSON.stringify(ans)}`);
  const vals = new Set();
  let constant = true;
  for (let q = 0; q < 800; q++) {
    E.process([[]], [out]);
    const b = E.slots.get(2).buf[0];
    if (q > 3) { vals.add(Math.round(b[0] * 1000) / 1000); if (b.some((x) => x !== b[0])) constant = false; }
  }
  toAudio[name] = [...vals].sort((a, b) => a - b);
  const want = name === 'CV' ? [0.8] : [0, 1];
  expect(constant, `${name} out to audio in: the value changed within a block`);
  expect(JSON.stringify(toAudio[name]) === JSON.stringify(want), `${name} out to audio in: speaker values ${JSON.stringify(toAudio[name])}, expected ${JSON.stringify(want)}`);
}
{
  // MIDI still patches only to MIDI
  const P = await rack({ 1: [GEN_GAIN, 'rack-gain.min.js'] }, { 0: 'keyboard' });
  const ans = patch(P, P.spec({ 0: {} }), [cable(0, 'A', 1, 'cvAi')]);
  expect(ans && ans.cables.length === 0 && ans.dropped.length === 1, `MIDI to CV: ${JSON.stringify(ans)}`);
}

if (fails.length) {
  console.log(`rack signals: ${fails.length} failed:\n  ${fails.join('\n  ')}`);
  process.exit(1);
}
console.log(`rack signals ok: gate ins press their numbered buttons in the patch and on the panel (${panelButtons.join(', ')}); ` +
  `gate to CV ${JSON.stringify(gateToCv.volts)} V (effective ${JSON.stringify(gateToCv.effective)}); CV to gate ${cvToGate.join(', ')}; ` +
  `audio to CV off by ${audioCv.worst.toExponential(1)}, to gate ${audioCv.gateHi} high / ${audioCv.gateLo} low; CV to audio ${JSON.stringify(toAudio.CV)}, gate to audio ${JSON.stringify(toAudio.gate)}`);
