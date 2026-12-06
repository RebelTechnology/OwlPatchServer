#!/usr/bin/env node
// The Rack page's node check (ci/quick.d/18-rack-worklet.sh; owl-gen-patches docs/rack-library.md section 9,
// D192, D193): the rack worklet (spa/src/rack/owl-worklet.js) plays the synthetic set's
// real web builds (test/fixtures/synthetic/builds/rack-*.min.js, written by the compiler) as the Rack page
// would, with the page's library catalogue (spa/src/containers/RackPage/libraryCatalogue.js) mapping their
// patch details. No browser, no network, Node only; about a second.
//
// - The catalogue: each fixture patch's details become a PatchSpec whose parameters are the ones its build
//   registers (by pid and name), its buttons and outputs by OwlProgram id; its default device (D195).
// - The worklet: each build loads into a slot and answers ready with its name and parameters; a row player ->
//   Gain (Lich) -> Button (Genius) -> speaker, patched with audio cables, plays the player's sine through both:
//   the speaker's signal is finite, within -1..1 and not silent; Gain at 0 leaves only the Button's own tone;
//   holding button A makes the tone louder; the gate out follows the button.
// - The start values (issue99, D207): the catalogue's parameters have no `init`, so the rack's first load sends no
//   value for them and each build starts at its own (Gain 0.5, Button's Pitch 0.25, as on the device), which its
//   `ready` reports and the build keeps while it plays.
// - The sequencer (owl-gen-patches D208, issue91): a sequencer's gate out (5 V, every step gated, 60 BPM) on the
//   Button build's trigger in A on a Genius, then its trigger in 1 on a Witch (D210), presses button A: the tone is
//   loud (0.5) while the gate is high and quiet (0.1) while it is low.
// - The generic device (owl-gen-patches D209, issue92): both builds on Generic panels laid out from the catalogue's
//   specs; knob A turns the Gain build's Gain, the sequencer's pitch out (4 V) on its CV in A sets it to 0.4, and the
//   sequencer's gate out on the Button build's gate in A presses button A.
// - The empty device (owl-gen-patches D212, issue118): a Genius with no patch between the player and the speaker
//   passes the player's sine through sample for sample at no CPU; the Gain build loaded into its slot replaces it.
//
// The worklet is loaded as the browser does (its text, evaluated in a scope with AudioWorkletProcessor,
// registerProcessor and sampleRate), as owl-gen-patches scripts/test-rack.mjs does.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VENDOR = path.join(ROOT, 'spa/src/rack');
const FIX = path.join(ROOT, 'test/fixtures/synthetic');
const { buildSpec, defaults, fromBuild } = await import(path.join(VENDOR, 'patching.js'));
const { withMappings } = await import(path.join(VENDOR, 'rack-mapping.js'));
const { specOf, defaultDeviceOf, libraryCatalogue, MODULAR_NOTE } = await import(path.join(ROOT, 'spa/src/containers/RackPage/libraryCatalogue.js'));

const fails = [];
const expect = (cond, what) => { if (!cond) fails.push(what); };

const detail = (seo) => JSON.parse(fs.readFileSync(path.join(FIX, `api/patch-${seo.toLowerCase()}.json`), 'utf8')).result;
const gainP = detail('Synthetic_Rack_Gain'), buttonP = detail('Synthetic_Rack_Button');
const code = (f) => fs.readFileSync(path.join(FIX, 'builds', f), 'utf8');

// ---------------------------------------------------------------- the catalogue's specs

const gain = specOf(gainP), button = specOf(buttonP);
expect(gain.model === 'Synthetic_Rack_Gain' && gain.parameters.length === 1 && gain.parameters[0].pid === 0 &&
  gain.parameters[0].id === 'A' && gain.parameters[0].name === 'Gain', `Gain's spec: ${JSON.stringify(gain.parameters)}`);
expect(button.buttons.length === 1 && button.buttons[0].id === 'BUTTON_A' && button.buttons[0].button === 4,
  `Button's buttons: ${JSON.stringify(button.buttons)}`);
expect(button.outputs.length === 1 && button.outputs[0].id === 'PUSHBUTTON' && button.outputs[0].button === 1,
  `Button's outputs: ${JSON.stringify(button.outputs)}`);
expect(gain.firmware.Modular.note === MODULAR_NOTE, 'the Modular note is not in the spec');
expect(defaultDeviceOf(gain) === 'Witch' && defaultDeviceOf(button) === 'Witch', `default devices ${defaultDeviceOf(gain)}, ${defaultDeviceOf(button)}`);

// the catalogue over the fixture files, as served (GET /patch/?seoName=, GET /builds/<id>?format=js&download=0)
const manifest = JSON.parse(fs.readFileSync(path.join(FIX, 'manifest.json'), 'utf8'));
const fetchFn = async (url) => {
  const e = manifest.entries.find((x) => '/api' + x.request.replace(/^\/api/, '') === url);
  if (!e) return { ok: false, status: 404, json: async () => ({ message: 'not found' }), text: async () => '' };
  const body = fs.readFileSync(path.join(FIX, e.file), 'utf8');
  return { ok: e.status === 200, status: e.status, json: async () => JSON.parse(body), text: async () => body };
};
const cat = libraryCatalogue({ api: '/api', fetchFn, patches: () => [] });
const ref = { library: gainP._id, seoName: gainP.seoName };
const described = await cat.describe(ref);
expect(JSON.stringify(described) === JSON.stringify(gain), 'describe() is not specOf(the details)');
expect((await cat.code(ref)) === code('rack-gain.min.js'), 'code() is not the web build');
let refused = null;
try { await cat.describe({ seoName: 'Synthetic_Faust_Tremolo' }); } catch (err) { refused = err.message; }
expect(/no web build/.test(refused || ''), `a patch without a web build is not refused: ${refused}`);
expect(JSON.stringify(cat.refOf('Synthetic_Rack_Gain')) === JSON.stringify({ seoName: 'Synthetic_Rack_Gain' }), 'refOf');

// ---------------------------------------------------------------- the worklet

const scope = { sampleRate: 48000, currentTime: 0, console, performance, processors: {} };
scope.AudioWorkletProcessor = class {
  constructor() { this.posts = []; this.port = { postMessage: (m) => this.posts.push(m), onmessage: null }; }
};
scope.registerProcessor = (name, cls) => { scope.processors[name] = cls; };
vm.createContext(scope);
vm.runInContext(fs.readFileSync(path.join(VENDOR, 'owl-worklet.js'), 'utf8'), scope, { filename: 'owl-worklet.js' });

const P = new scope.processors['owl-processor']();
P.message({ type: 'source', kind: 'sine' });
/** The values the rack's first load sends for spec `m` (rack-component.js loadValues, D207): none for a parameter
 * with no `init`. */
const firstValues = (m) => {
  const all = defaults(m), v = {};
  for (const p of m.parameters) if (!fromBuild(p)) v[p.pid] = all[p.pid];
  return v;
};
const ready = async (slot, m, file) => {
  // a load waits one quantum of fade-out while another slot plays (D128)
  const pr = P.message({ type: 'load', id: 10 + slot, slot, code: code(file), values: firstValues(m) });
  if (P.queue.length) P.process([[]], [[new Float32Array(128), new Float32Array(128)]]);
  await pr;
  const r = P.posts.filter((x) => x.slot === slot && (x.type === 'ready' || x.type === 'error')).pop();
  expect(r && r.type === 'ready', `${m.model}: ${JSON.stringify(r)}`);
  return r || {};
};
const rg = await ready(1, gain, 'rack-gain.min.js');
const rb = await ready(2, button, 'rack-button.min.js');
expect(rg.name === 'SyntheticRackGain' && rg.names && rg.names[0] === 'Gain' && Math.abs(rg.values[0] - 0.5) < 1e-6,
  `Gain's build: ${rg.name} ${JSON.stringify(rg.names)} ${JSON.stringify(rg.values)}`);
expect(rb.name === 'SyntheticRackButton' && rb.names && rb.names[0] === 'Pitch', `Button's build: ${rb.name} ${JSON.stringify(rb.names)}`);
// the start values (D207): the specs ask for the builds' own, the first load sends none, the ready gives them
expect(gain.parameters.concat(button.parameters).every(fromBuild), `a catalogue parameter has an init: ${JSON.stringify(gain.parameters.concat(button.parameters))}`);
expect(JSON.stringify(firstValues(gain)) === '{}' && JSON.stringify(firstValues(button)) === '{}', 'the first load sends values');
expect(Math.abs(rb.values[0] - 0.25) < 1e-6, `Button's own Pitch: ${JSON.stringify(rb.values)} (not 0.25)`);
// every parameter the spec declares is one the build registers, by pid and name
for (const [m, r] of [[gain, rg], [button, rb]]) {
  for (const p of m.parameters) expect(r.names && r.names[p.pid] === p.name, `${m.model}: parameter ${p.pid} ${p.name} is ${r.names && r.names[p.pid]} in the build`);
}
for (const [slot, module] of [[0, 'player'], [3, 'speaker']]) {
  P.message({ type: 'load', id: 20 + slot, slot, module });
}
P.message({ type: 'order', slots: [0, 1, 2, 3] });
const cable = (a, ja, b, jb) => ({ from: { build: a, jack: ja }, to: { build: b, jack: jb } });
const builds = { 0: {}, 1: buildSpec('Lich', withMappings(gain, ['Lich'])), 2: buildSpec('Genius', withMappings(button, ['Genius'])), 3: {} };
P.message({ type: 'cables', id: 30, builds, cables: [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR'),
  cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR'), cable(2, 'outL', 3, 'inL'), cable(2, 'outR', 3, 'inR')] });
const ans = P.posts.filter((x) => x.type === 'cables').pop();
expect(ans && ans.cables.length === 6 && !ans.dropped.length && ans.run.join() === '0,1,2,3', `the row's cables: ${JSON.stringify(ans)}`);

const out = [new Float32Array(128), new Float32Array(128)];
/** `n` quanta: the speaker's peak, and whether every sample was finite and within -1..1 */
const run = (n) => {
  let peak = 0, ok = true;
  for (let i = 0; i < n; i++) {
    P.process([[]], [out]);
    for (const ch of P.slots.get(3).buf) for (const x of ch) { if (!Number.isFinite(x) || Math.abs(x) > 1) ok = false; peak = Math.max(peak, Math.abs(x)); }
  }
  return { peak, ok };
};
P.posts.length = 0;
const a = run(400);
expect(a.ok && a.peak > 0.2, `player -> Gain -> Button -> speaker: peak ${a.peak}, finite and in range ${a.ok}`);
// the builds play at their own values: Gain 0.5, Pitch 0.25
const m0 = P.posts.filter((x) => x.type === 'meter').pop();
const own = m0 && m0.slots && [m0.slots[1], m0.slots[2]].map((x) => x && x.values && x.values[0]);
expect(own && Math.abs(own[0] - 0.5) < 1e-6 && Math.abs(own[1] - 0.25) < 1e-6, `the builds' values while playing: ${JSON.stringify(own)} (not 0.5, 0.25)`);
// Gain at 0: the player is gone, the Button's quiet tone (0.1) stays
P.message({ type: 'param', slot: 1, pid: 0, value: 0 });
run(20);
const b = run(200);
expect(b.ok && b.peak > 0.05 && b.peak < 0.15, `Gain at 0: the Button's quiet tone alone, peak ${b.peak}`);
// button A held: the tone at 0.5; the gate out (PUSHBUTTON) follows
P.message({ type: 'button', slot: 2, ids: [4], value: 1 });
run(20);
const c = run(200);
expect(c.ok && c.peak > 0.4 && c.peak < 0.6, `button A held: peak ${c.peak}`);
P.posts.length = 0;
run(100);
const meter = P.posts.filter((x) => x.type === 'meter').pop();
const btn = meter && meter.slots && meter.slots[2];
expect(btn && (btn.buttons & 2) !== 0, `the gate out does not follow the button: ${JSON.stringify(btn && btn.buttons)}`);

// the sequencer (owl-gen-patches D208): its gate out (5 V) on the Button's trigger in A (Genius) and then on its
// trigger in 1 (Witch, D210) presses button A, so the tone is loud while a step's gate is high and quiet between
P.message({ type: 'button', slot: 2, ids: [4], value: 0 });
P.message({ type: 'load', id: 40, slot: 4, module: 'sequencer' });
P.message({ type: 'order', slots: [0, 4, 1, 2, 3] });
P.message({ type: 'seq', slot: 4, bpm: 60, length: 16, notes: new Array(16).fill(12), gates: new Array(16).fill(true) });
// the Witch's audio in and out are stereo jacks, a cable on each channel (D133)
const ch = (c, side, n) => ({ ...c, [side]: { ...c[side], ch: n } });
const rows = {
  Genius: [cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR'), cable(2, 'outL', 3, 'inL'), cable(2, 'outR', 3, 'inR')],
  Witch: [ch(cable(1, 'outL', 2, 'in'), 'to', 0), ch(cable(1, 'outR', 2, 'in'), 'to', 1),
    ch(cable(2, 'out', 3, 'inL'), 'from', 0), ch(cable(2, 'out', 3, 'inR'), 'from', 1)],
};
const seqGate = {};
for (const [device, jack] of [['Genius', 'g1i'], ['Witch', 'g1i']]) {
  const bs = { ...builds, 2: buildSpec(device, withMappings(button, [device])), 4: {} };
  const row = [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR'), ...rows[device]];
  P.message({ type: 'cables', id: 41, builds: bs, cables: [...row, cable(4, 'gate', 2, jack)] });
  const ok = P.posts.filter((x) => x.type === 'cables').pop();
  expect(ok && ok.cables.length === 7 && !ok.dropped.length, `the sequencer's gate on the ${device}'s ${jack}: ${JSON.stringify(ok)}`);
  run(40);
  const seq = P.slots.get(4), hi = [], lo = [];
  for (let q = 0; q < 600; q++) {
    const high = seq.high, r = run(1);
    // a quantum or two after an edge is either: the gate reaches the build a block later, and the tone ramps
    (high ? hi : lo).push(r.peak);
  }
  const med = (xs) => xs.slice().sort((x, y) => x - y)[Math.floor(xs.length / 2)] || 0;
  seqGate[device] = { high: med(hi), low: med(lo), edges: P.cables.find((k) => k.from.b === 4) ? P.cables.find((k) => k.from.b === 4).edges : 0 };
  const g = seqGate[device];
  expect(hi.length > 100 && lo.length > 100 && g.high > 0.4 && g.low < 0.15 && g.edges >= 5,
    `the sequencer's gate on the ${device}'s ${jack}: tone ${g.high} while high, ${g.low} while low, ${g.edges} gates`);
}

// the generic device (owl-gen-patches D209, issue92): both builds on Generic panels laid out from their specs, as the
// Rack page's catalogue gives them (no mapping data); every control drives its own id: knob A Gain (pid 0) and its
// CV in cvAi, button A's gate in gAi
const genGain = withMappings(gain, ['Generic']), genButton = withMappings(button, ['Generic']);
const gs = { 1: buildSpec('Generic', genGain), 2: buildSpec('Generic', genButton) };
const jackIds = (b) => b.jacks.map((j) => j.id);
expect(jackIds(gs[1]).includes('cvAi') && jackIds(gs[2]).includes('gAi') && jackIds(gs[2]).includes('gPo'),
  `the generic panels' jacks: Gain ${jackIds(gs[1])}, Button ${jackIds(gs[2])}`);
P.message({ type: 'seq', slot: 4, bpm: 60, length: 16, notes: new Array(16).fill(48), gates: new Array(16).fill(true) });
const genRow = [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR'), cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR'),
  cable(2, 'outL', 3, 'inL'), cable(2, 'outR', 3, 'inR')];
const genCables = (extra) => {
  P.message({ type: 'cables', id: 50, builds: { ...builds, ...gs, 4: {} }, cables: [...genRow, ...extra] });
  const ok = P.posts.filter((x) => x.type === 'cables').pop();
  expect(ok && ok.cables.length === genRow.length + extra.length && !ok.dropped.length, `the generic row's cables: ${JSON.stringify(ok)}`);
  run(40);
};
const effGain = () => { P.posts.length = 0; run(30); const m = P.posts.filter((x) => x.type === 'meter').pop(); return m && m.slots[1] && m.slots[1].effective[0]; };
genCables([]);
P.message({ type: 'button', slot: 2, ids: [1, 4], value: 0 });
P.message({ type: 'param', slot: 1, pid: 0, value: 0 });
run(20);
const gen = { quiet: run(200).peak };
// knob A (Gain) turned up to 0.8: the player through (0.8 of the sine with the tone's 0.1, within -1..1)
P.message({ type: 'param', slot: 1, pid: 0, value: 0.8 });
run(20);
const knobRun = run(200);
gen.knob = knobRun.peak;
expect(knobRun.ok, 'the generic Gain at 0.8: a sample not finite or past -1..1');
P.message({ type: 'param', slot: 1, pid: 0, value: 0 });
run(20);
gen.back = run(200).peak;
// the sequencer's pitch out (every note 48 semitones: 4 V) on CV in A: Gain 0 + 4 V of the Genius's 10 V = 0.4
genCables([cable(4, 'pitch', 1, 'cvAi')]);
gen.cvEff = effGain();
gen.cv = run(200).peak;
expect(gen.quiet > 0.05 && gen.quiet < 0.15 && gen.knob > 0.8 && gen.knob < 1 && Math.abs(gen.back - gen.quiet) < 0.02,
  `the generic Gain's knob A: ${gen.quiet} at 0, ${gen.knob} at 0.8, ${gen.back} at 0 again`);
expect(Math.abs((gen.cvEff ?? -1) - 0.4) < 0.02 && gen.cv > gen.quiet + 0.05 && gen.cv < gen.knob,
  `the generic Gain's CV in A at 4 V: effective ${gen.cvEff} (not 0.4), peak ${gen.cv}`);
// the sequencer's gate out on gate in A presses button A (with the Pushbutton): the tone loud while high
genCables([cable(4, 'gate', 2, 'gAi')]);
{
  const seq = P.slots.get(4), hi = [], lo = [];
  for (let q = 0; q < 600; q++) { const high = seq.high; (high ? hi : lo).push(run(1).peak); }
  const med = (xs) => xs.slice().sort((x, y) => x - y)[Math.floor(xs.length / 2)] || 0;
  gen.high = med(hi); gen.low = med(lo);
  expect(hi.length > 100 && lo.length > 100 && gen.high > 0.4 && gen.low < 0.15,
    `the sequencer's gate on the generic Button's gate in A: tone ${gen.high} while high, ${gen.low} while low`);
}

// the empty device (owl-gen-patches D212, issue118: Add device with no search result added): a Genius with no patch
// (`load {empty}`, no build) between a player and the speaker passes the player's sine through sample for sample, at
// no CPU; the Gain build loaded into its slot then replaces it and plays
const empty = {};
{
  const E = new scope.processors['owl-processor']();
  E.message({ type: 'source', kind: 'sine' });
  E.message({ type: 'load', id: 1, slot: 0, module: 'player' });
  E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
  E.message({ type: 'load', id: 3, slot: 2, module: 'speaker' });
  const r = E.posts.find((x) => x.type === 'ready' && x.slot === 1);
  expect(r && r.empty === true && r.name === 'No patch', `the empty Genius's ready: ${JSON.stringify(r)}`);
  E.message({ type: 'order', slots: [0, 1, 2] });
  E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: buildSpec('Genius', withMappings({ model: 'No patch', parameters: [], buttons: [], outputs: [] }, ['Genius'])), 2: {} },
    cables: [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR'), cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR')] });
  const o = [new Float32Array(128), new Float32Array(128)];
  let diff = 0, peak = 0;
  for (let i = 0; i < 400; i++) {
    E.process([[]], [o]);
    const src = E.slots.get(0).out, sp = E.slots.get(2).buf;
    for (const c of [0, 1]) for (let k = 0; k < 128; k++) { if (!Object.is(sp[c][k], src[c][k])) diff++; peak = Math.max(peak, Math.abs(sp[c][k])); }
  }
  const m = E.posts.filter((x) => x.type === 'meter').pop();
  empty.peak = peak; empty.cpu = m && m.slots[1] ? m.slots[1].cpu : null;
  expect(diff === 0 && peak > 0.4 && empty.cpu === 0, `the empty Genius: ${diff} samples differ from the player's, peak ${peak}, CPU ${empty.cpu}`);
  const pr = E.message({ type: 'load', id: 5, slot: 1, code: code('rack-gain.min.js'), values: firstValues(gain) });
  if (E.queue.length) E.process([[]], [o]);
  await pr;
  E.message({ type: 'cables', id: 6, builds: { 0: {}, 1: buildSpec('Genius', withMappings(gain, ['Genius'])), 2: {} },
    cables: [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR'), cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR')] });
  let after = 0;
  for (let i = 0; i < 400; i++) { E.process([[]], [o]); for (const x of E.slots.get(2).buf[0]) after = Math.max(after, Math.abs(x)); }
  empty.after = after;
  expect(!E.slots.get(1).empty && after > 0.05, `the Gain build into the empty Genius's slot: empty ${E.slots.get(1).empty}, peak ${after}`);
}

// removing a module (issue87): it is disconnected fully from the audio path, so nothing of it is heard and a device
// input it fed is silent, not on the rack's own source; a rack where no module was removed (the patch page) still
// hears the source. player -> an empty Genius -> speaker, the Genius's inputs cabled to the player, then the player
// unloaded (stopped or playing) and the Genius's inputs left with no cable; the same with a keyboard's sine
const gone = {};
{
  const spec = buildSpec('Genius', withMappings({ model: 'No patch', parameters: [], buttons: [], outputs: [] }, ['Genius']));
  const o = [new Float32Array(128), new Float32Array(128)];
  const speakerPeak = (E, blocks = 200) => { let pk = 0; for (let i = 0; i < blocks; i++) { E.process([[]], [o]); for (const c of [0, 1]) for (const x of E.slots.get(2).buf[c]) pk = Math.max(pk, Math.abs(x)); } return pk; };
  const row = (E, withPlayer) => {
    E.message({ type: 'source', kind: 'sine' });
    if (withPlayer) E.message({ type: 'load', id: 1, slot: 0, module: 'player' });
    E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
    E.message({ type: 'load', id: 3, slot: 2, module: 'speaker' });
    E.message({ type: 'order', slots: withPlayer ? [0, 1, 2] : [1, 2] });
  };
  const out = [cable(1, 'outL', 2, 'inL'), cable(1, 'outR', 2, 'inR')];
  const into = [cable(0, 'outL', 1, 'inL'), cable(0, 'outR', 1, 'inR')];
  for (const playing of [false, true]) {
    const E = new scope.processors['owl-processor']();
    row(E, true);
    E.message({ type: 'play', slot: 0, on: playing });
    E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: spec, 2: {} }, cables: [...into, ...out] });
    const before = speakerPeak(E);
    E.message({ type: 'unload', id: 5, slot: 0 });
    E.message({ type: 'cables', id: 6, builds: { 1: spec, 2: {} }, cables: out });
    const after = speakerPeak(E);
    gone[playing ? 'playing' : 'stopped'] = { before, after };
    expect(playing ? before > 0.4 : before === 0, `the player ${playing ? 'playing' : 'stopped'}: the speaker's peak ${before} before it is removed`);
    expect(after === 0, `the last player removed (${playing ? 'playing' : 'stopped'}): a device input with no cable still hears the source, speaker peak ${after}`);
  }
  // a removed module that is not a player: a keyboard's sine into the device, no player in the rack
  {
    const E = new scope.processors['owl-processor']();
    E.message({ type: 'source', kind: 'sine' });
    E.message({ type: 'load', id: 1, slot: 0, module: 'keyboard' });
    E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
    E.message({ type: 'load', id: 3, slot: 2, module: 'speaker' });
    E.message({ type: 'order', slots: [0, 1, 2] });
    E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: spec, 2: {} }, cables: [cable(0, 'sine', 1, 'inL'), cable(0, 'sine', 1, 'inR'), ...out] });
    E.message({ type: 'midi', slot: 0, status: 0x90, d1: 69, d2: 100 });
    const before = speakerPeak(E);
    E.message({ type: 'unload', id: 5, slot: 0 });
    E.message({ type: 'cables', id: 6, builds: { 1: spec, 2: {} }, cables: out });
    const after = speakerPeak(E);
    gone.keyboard = { before, after };
    expect(before > 0.1, `the keyboard's sine into the device: the speaker's peak ${before}`);
    expect(after === 0, `the keyboard removed: a device input it fed is not silent, speaker peak ${after}`);
  }
  // two players: removing one leaves the other heard and the device input the removed one fed silent
  {
    const E = new scope.processors['owl-processor']();
    row(E, true);
    E.message({ type: 'load', id: 7, slot: 3, module: 'player' });
    E.message({ type: 'play', slot: 0, on: true });
    E.message({ type: 'play', slot: 3, on: true });
    E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: spec, 2: {}, 3: {} }, cables: [cable(0, 'outL', 1, 'inL'), cable(3, 'outR', 1, 'inR'), ...out] });
    E.message({ type: 'unload', id: 5, slot: 0 });
    E.message({ type: 'cables', id: 6, builds: { 1: spec, 2: {}, 3: {} }, cables: [cable(3, 'outR', 1, 'inR'), ...out] });
    let l = 0, r = 0;
    for (let i = 0; i < 200; i++) { E.process([[]], [o]); for (const x of E.slots.get(2).buf[0]) l = Math.max(l, Math.abs(x)); for (const x of E.slots.get(2).buf[1]) r = Math.max(r, Math.abs(x)); }
    gone.two = { l, r };
    expect(l === 0 && r > 0.4, `one of two players removed: the input it fed is ${l}, the other player's is ${r}`);
  }
  // the rack page's rack (issue92): a Player removed before the audio started (the worklet never saw it, so no
  // cable of it was cut) leaves no sound: with `modules` on, a device input with no cable is silent with no player
  {
    const E = new scope.processors['owl-processor']();
    E.message({ type: 'modules', on: true });
    row(E, false);
    E.message({ type: 'cables', id: 4, builds: { 1: spec, 2: {} }, cables: out });
    gone.beforeStart = speakerPeak(E);
    expect(gone.beforeStart === 0, `a rack page's rack with no player (removed before the audio started): a device input with no cable hears the source, speaker peak ${gone.beforeStart}`);
  }
  // the keyboard's saw, sine and square scale with the note's velocity (issue93); its MIDI outs carry the velocity as played
  gone.velocity = {};
  for (const jack of ['saw', 'sine', 'square']) {
    const level = (vel) => {
      const E = new scope.processors['owl-processor']();
      E.message({ type: 'load', id: 1, slot: 0, module: 'keyboard' });
      E.message({ type: 'load', id: 2, slot: 1, empty: true, name: 'No patch' });
      E.message({ type: 'load', id: 3, slot: 2, module: 'speaker' });
      E.message({ type: 'order', slots: [0, 1, 2] });
      E.message({ type: 'cables', id: 4, builds: { 0: {}, 1: spec, 2: {} }, cables: [cable(0, jack, 1, 'inL'), cable(0, jack, 1, 'inR'), cable(0, 'midi', 1, 'midi1'), ...out] });
      E.message({ type: 'midi', slot: 0, status: 0x90, d1: 69, d2: vel });
      const q = E.slots.get(1).midi.slice();
      return { peak: speakerPeak(E), midi: q };
    };
    const hi = level(127), lo = level(40);
    gone.velocity[jack] = { hi: hi.peak, lo: lo.peak };
    expect(hi.peak > 0.1 && lo.peak > 0 && lo.peak < hi.peak * 0.5, `the keyboard's ${jack}: speaker peak ${lo.peak} at velocity 40, ${hi.peak} at velocity 127`);
    expect(JSON.stringify(hi.midi) === JSON.stringify([0x90, 69, 127]) && JSON.stringify(lo.midi) === JSON.stringify([0x90, 69, 40]),
      `the keyboard's MIDI out with the ${jack} patched: ${JSON.stringify(hi.midi)} at velocity 127, ${JSON.stringify(lo.midi)} at velocity 40`);
  }
  // the patch page: no player ever, a device input with no cable hears the source
  const P = new scope.processors['owl-processor']();
  row(P, false);
  P.message({ type: 'cables', id: 4, builds: { 1: spec, 2: {} }, cables: out });
  gone.page = speakerPeak(P);
  expect(gone.page > 0.4, `a rack with no player (the patch page): a device input with no cable hears the source, speaker peak ${gone.page}`);
}

if (fails.length) {
  console.log(`rack worklet: ${fails.length} failed:\n  ${fails.join('\n  ')}`);
  process.exit(1);
}
console.log(`rack worklet ok: 2 library builds (${code('rack-gain.min.js').length} and ${code('rack-button.min.js').length} bytes) ` +
  `in the rack worklet; player -> Gain -> Button -> speaker peak ${a.peak.toFixed(3)}, Gain 0 ${b.peak.toFixed(3)}, ` +
  `button held ${c.peak.toFixed(3)}; each build at its own start values (Gain 0.5, Pitch 0.25, D207); ` +
  `the sequencer's gate on button A: ${Object.entries(seqGate).map(([d, g]) => `${d} ${g.high.toFixed(3)} high, ${g.low.toFixed(3)} low (${g.edges} gates)`).join(', ')}; ` +
  `on Generic panels (D209): knob A ${gen.quiet.toFixed(3)} at 0, ${gen.knob.toFixed(3)} at 0.8; CV in A 4 V: Gain ${gen.cvEff.toFixed(3)}, peak ${gen.cv.toFixed(3)}; ` +
  `gate in A ${gen.high.toFixed(3)} high, ${gen.low.toFixed(3)} low; an empty Genius (D212) passes the sine through (peak ${empty.peak.toFixed(3)}, CPU ${empty.cpu}), ` +
  `the Gain build then in its slot ${empty.after.toFixed(3)}; a removed module is silent: the speaker ${gone.stopped.after} (player stopped), ${gone.playing.after} (playing), ${gone.keyboard.after} (keyboard), ${gone.two.l} (one of two players), ${gone.beforeStart} (removed before the audio started); the keyboard's outs at velocity 40 / 127: ${Object.entries(gone.velocity).map(([j, v]) => `${j} ${v.lo.toFixed(3)} / ${v.hi.toFixed(3)}`).join(', ')}, its MIDI unchanged; the patch page's source ${gone.page.toFixed(3)}; specs, default devices and the catalogue as the page uses them`);
