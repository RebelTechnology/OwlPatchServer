#!/usr/bin/env node
// The rack's headers and module panels (ci/quick.d/19-rack-panels.sh), in node: the real rack worklet
// (spa/src/rack/owl-worklet.js) and the real rack component (spa/src/rack/rack-component.js, over test/dom-stub.mjs)
// joined by their messages, as the page joins them. No browser, no audio device, no network; a few seconds.
//
// - Every header, of every device and module, has three rows of one height: the title with the remove button, the
//   picker, the meter; so the headers are as tall as each other and the panels under them line up. Nothing else is in
//   a header (no slider, no route switch, no trace); those controls are in the panel's strip or on the panel.
// - A device's title opens a menu of the devices; choosing one makes the slot that device, with its patch.
// - The LFO's header has no waveform display; its panel has an out for each shape and the tap tempo button first
//   of the three in its top row.
// - The Player, Speaker and LFO panels each have a bar across their two meters that works as one vertical slider:
//   dragging it sets the player's level, the master volume and the LFO's speed, and the meters still show the signal.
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
const QUANTUM = 128;
const out2 = () => [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
const run = (E, quanta) => { for (let i = 0; i < quanta; i++) E.process([[]], [out2()]); };

let worklet = null;
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {} async suspend() {} async close() { this.state = 'closed'; }
};
globalThis.AudioWorkletNode = class {
  constructor() {
    worklet = new scope.processors['owl-processor']();
    this.port = { postMessage: (m) => worklet.message(m), onmessage: null };
    worklet.forward = (m) => this.port.onmessage?.({ data: m });
  }
  connect() {} disconnect() {}
};
const { createRack, parseRack } = await import(path.join(RACK, 'index.js'));
const catalogue = { list: async () => [], describe: async () => { throw new Error('none'); }, code: async () => '', refOf: () => ({}) };
const DEVICES = ['Modular', 'Lich', 'Genius', 'Magus', 'Witch', 'Generic'];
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
const headers = (host) => host.querySelectorAll('.rack-head');
const slotOf = (rack, kind) => rack.internal.row.find((s) => s.kind === kind);

let failures = 0, checks = 0;
const check = async (what, fn) => {
  checks++;
  try { await fn(); } catch (err) { failures++; console.log(`rack-panels: FAIL ${what}: ${err.stack.split('\n').slice(0, 8).join('\n  ')}`); }
};

// every device, then every module: four devices fit a row, so two racks
const rackWith = async (devs) => {
  const r = await make(link(`v=2&rack=${devs.join(',')}`));
  for (const kind of ['lfo', 'keyboard', 'sequencer']) await r.rack.addModule(kind);
  return r;
};

// ---------------------------------------------------------------- the headers

await check('every header has three rows of one height: the title with the remove button, the picker, the meter', async () => {
  const kinds = new Set(), heights = new Set();
  for (const devs of [['Modular', 'Lich', 'Genius', 'Magus'], ['Witch', 'Generic']]) {
    const { host, rack } = await rackWith(devs);
    const hs = headers(host);
    assert.equal(hs.length, rack.slots().length, 'a header for every device and module');
    for (const h of hs) {
      const what = h.getAttribute('aria-label');
      const rows = h.children.filter((c) => c.classList.contains('head-row'));
      assert.deepEqual(rows.map((r) => r.dataset.row), ['1', '2', '3'], `${what}: three rows`);
      assert.equal(h.children.length, 3, `${what}: nothing but the rows`);
      for (const r of rows) assert.match(r.style.height, /^\d+px$/, `${what}: row ${r.dataset.row} has its height`);
      heights.add(rows.map((r) => r.style.height).join(' '));
      // row 1: the title, the remove button; row 3: the meter
      assert.ok(rows[0].querySelector('button[data-act="name"]'), `${what}: the title`);
      assert.ok(rows[0].querySelector('button[data-act="remove"]'), `${what}: the remove button`);
      assert.equal(rows[0].querySelectorAll('button[data-act="name"]')[0].textContent.length > 0, true, `${what}: a title`);
      assert.equal(rows[2].querySelectorAll('.meter').length, 2, `${what}: the meter, two bars`);
      // the picker: a device's patch, the player's source, the keyboard's octave, the sequencer's loop; the others' row is empty
      const picker = { device: 'patch', player: 'source', keyboard: 'octave', sequencer: 'loop' }[rack.slots().find((s) => `${s.kind}` && h.parentNode && +h.parentNode.dataset.slot === s.slot).kind];
      if (picker) assert.ok(rows[1].querySelector(`select[data-act="${picker}"]`), `${what}: the ${picker} picker in row 2`);
      else assert.equal(rows[1].children.length, 0, `${what}: no picker`);
      // nothing else: sliders, route switches, traces and CPU labels are on the panel or in the meter row
      assert.equal(h.querySelectorAll('input').length, 0, `${what}: no slider or switch in the header`);
      assert.equal(h.querySelectorAll('svg').length, 0, `${what}: no drawing in the header`);
      assert.equal(h.querySelectorAll('select[data-act="device"], select[data-act="shape"]').length, 0, `${what}: no device or shape menu`);
    }
    for (const s of rack.slots()) kinds.add(s.kind);
    await rack.destroy();
  }
  assert.deepEqual([...kinds].sort(), ['device', 'keyboard', 'lfo', 'player', 'sequencer', 'speaker'], 'devices and modules seen');
  assert.equal(heights.size, 1, `the rows' heights are the same in every header: ${[...heights].join(' | ')}`);
});

await check('the Player and Speaker headers have the same three rows (the speaker\'s picker is empty)', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  const hs = headers(host);
  assert.equal(hs.length, 3, 'a device, the player and the speaker');
  const rows = (h) => h.children.map((r) => [r.dataset.row, r.style.height]);
  assert.deepEqual(rows(hs[0]), rows(hs[1]));
  assert.deepEqual(rows(hs[1]), rows(hs[2]));
  await rack.destroy();
});

await check('what the header has no room for is in the panel\'s strip: the route switch, the keyboard\'s velocity, the sequencer\'s steps', async () => {
  const { host, rack } = await rackWith(['Witch']);
  const strips = host.querySelectorAll('.rack-col').map((c) => [c.dataset.kind, c.querySelector('.head-panel')]);
  assert.ok(strips.every(([, e]) => e), 'a strip in every column');
  const byKind = Object.fromEntries(strips.map(([k, e]) => [k, e]));
  assert.ok(byKind.keyboard.querySelector('input[data-act="velocity"]'), 'the keyboard\'s velocity');
  for (const act of ['bpm', 'length', 'reseed']) assert.ok(byKind.sequencer.querySelector(`[data-act="${act}"]`), `the sequencer's ${act}`);
  assert.equal(byKind.lfo.children.length, 0, 'nothing for the LFO');
  await rack.destroy();
});

// ---------------------------------------------------------------- the device menu

await check('a device\'s title opens a menu of the devices, and choosing one makes the slot that device', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  const col = () => host.querySelector('.rack-col[data-kind="device"]');
  const menu = () => col().querySelector('.head-menu');
  assert.ok(menu().hidden, 'the menu is closed');
  assert.equal(col().querySelectorAll('select[data-act="device"]').length, 0, 'no device select');
  col().querySelector('button[data-act="name"]').onclick();
  assert.ok(!menu().hidden, 'the title opens it');
  assert.equal(col().querySelector('button[data-act="name"]').getAttribute('aria-expanded'), 'true');
  assert.deepEqual(menu().querySelectorAll('button').map((b) => b.dataset.act.replace('device-', '')), DEVICES, 'the devices offered');
  assert.equal(menu().querySelector('button[data-act="device-Genius"]').getAttribute('aria-checked'), 'true', 'the current device');
  menu().querySelector('button[data-act="device-Lich"]').onclick();
  assert.equal(rack.slots().find((s) => s.kind === 'device').device, 'Lich', 'the slot is a Lich');
  assert.ok(menu().hidden, 'the menu closes');
  assert.equal(col().querySelector('button[data-act="name"]').textContent, 'Lich', 'the title says so');
  // the title again, then again: it closes
  col().querySelector('button[data-act="name"]').onclick();
  assert.ok(!menu().hidden);
  col().querySelector('button[data-act="name"]').onclick();
  assert.ok(menu().hidden, 'the title closes it');
  // a module's title opens nothing
  const player = host.querySelector('.rack-col[data-kind="player"]');
  assert.equal(player.querySelectorAll('.head-menu').length, 0, 'the player has no menu');
  await rack.destroy();
});

// ---------------------------------------------------------------- the LFO

await check('the LFO\'s header has no waveform display; its panel has an out for each shape and the tap button first of the top row', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  await rack.addModule('lfo');
  const head = host.querySelector('.rack-col[data-kind="lfo"] .rack-head');
  assert.equal(head.querySelectorAll('svg, path, .head-trace').length, 0, 'no waveform display in the header');
  assert.equal(head.querySelectorAll('select, input, button[data-act="tap"]').length, 0, 'no shape, speed or tap in the header');
  const panel = host.querySelector('svg[data-module="lfo"]');
  assert.equal(panel.querySelectorAll('path.mod-wave').length, 0, 'no waveform on the panel');
  const jacks = ['sine', 'saw', 'triangle', 'square', 'random'];
  const s = slotOf(rack, 'lfo');
  assert.deepEqual(Object.keys(s.roles), jacks, 'an out for each shape');
  // the panel's top row: the tap button, then the first two outs; the second row the other three
  const tap = panel.querySelector('g[data-act="tap"]');
  assert.ok(tap, 'the tap button is on the panel');
  const tapBox = tap.querySelector('rect.mod-tap-face');
  const tapX = +tapBox.getAttribute('x') + +tapBox.getAttribute('width') / 2, tapY = +tapBox.getAttribute('y') + +tapBox.getAttribute('height') / 2;
  const nuts = panel.querySelectorAll('g.jack').map((g) => { const c = g.querySelector('circle.jack-nut'); return { x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), name: g.querySelector('title').textContent }; });
  assert.equal(nuts.length, 5);
  const top = nuts.filter((n) => n.y === tapY);
  assert.deepEqual(top.map((n) => n.name), ['LFO Sine', 'LFO Saw'], 'the two outs in the top row with the tap button');
  assert.ok(tapX < Math.min(...top.map((n) => n.x)), 'the tap button is the first of the three');
  assert.ok(nuts.filter((n) => n.y !== tapY).every((n) => n.y > tapY), 'the other three below');
  const labels = panel.querySelectorAll('text.mod-label').map((x) => x.textContent);
  assert.deepEqual(['TAP', 'SIN', 'SAW', 'TRI', 'SQR', 'RND'].filter((x) => labels.includes(x)), ['TAP', 'SIN', 'SAW', 'TRI', 'SQR', 'RND'], 'the labels');
  await rack.destroy();
});

// ---------------------------------------------------------------- the faders

/** Drag the fader `act` of the module `kind` (a pointer down at `from`, moves to the rest, up): positions are the share of the
 * bar's travel from the bottom (0) to the top (1); the bar's box is 44 mm tall at one pixel a millimetre. */
function drag(host, kind, act, shares) {
  const g = host.querySelector(`svg[data-module="${kind}"] g[data-act="${act}"]`);
  assert.ok(g, `the ${kind}'s ${act} fader`);
  const hit = g.querySelector('rect.mod-hit');
  hit.getBoundingClientRect = () => ({ left: 0, top: 0, right: 21, bottom: 44, width: 21, height: 44, x: 0, y: 0 });
  const fire = (type, share) => {
    const e = new Event(type);
    Object.assign(e, { clientX: 10, clientY: 42 - 40 * share, pointerId: 7, button: 0 });
    g.dispatchEvent(e);
  };
  fire('pointerdown', shares[0]);
  for (const x of shares.slice(1)) fire('pointermove', x);
  fire('pointerup', shares.at(-1));
  return g;
}

await check('dragging the Player\'s fader sets its level, and the meters still show the signal', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  const E = await start(rack);
  const player = slotOf(rack, 'player');
  const g0 = host.querySelector('svg[data-module="player"]');
  assert.equal(g0.querySelectorAll('input').length + host.querySelectorAll('input[data-act="level"]').length, 0, 'no level slider');
  assert.ok(g0.querySelector('g[data-act="level"]'), 'the level fader on the Player');
  // across both meters: as wide as the two bars together
  const bars = g0.querySelectorAll('rect.mod-meter-bg').map((r) => [+r.getAttribute('x'), +r.getAttribute('x') + +r.getAttribute('width')]);
  const fader = g0.querySelector('g[data-act="level"] rect.mod-fader-bar');
  assert.ok(+fader.getAttribute('x') <= bars[0][0] && +fader.getAttribute('x') + +fader.getAttribute('width') >= bars[1][1], 'the bar lies across both meters');
  drag(host, 'player', 'level', [0.5, 0.25]);
  near(player.db, -40 + 46 * 0.25, 0.26, 'the level at a quarter of the travel');
  near(E.slots.get(player.slot).gain, 10 ** (player.db / 20), 1e-9, 'the worklet has it');
  assert.equal(rack.state().players[0].db, player.db, 'it is in the state');
  drag(host, 'player', 'level', [0.5, 1]);
  assert.equal(player.db, 6, 'the top: +6 dB');
  drag(host, 'player', 'level', [0.5, 0]);
  assert.equal(player.db, -40, 'the bottom: -40 dB');
  const g = host.querySelector('svg[data-module="player"] g[data-act="level"]');
  assert.equal(g.getAttribute('aria-valuenow'), '-40');
  g.dispatchEvent(new Event('dblclick'));
  assert.equal(player.db, 0, 'a double-click: 0 dB');
  near(+host.querySelector('svg[data-module="player"] rect.mod-fader-bar').getAttribute('y') + 1.2, 90 - 40 * 40 / 46, 0.1, 'the bar at 0 dB');
  // the keys
  const key = (k) => { const e = new Event('keydown'); Object.assign(e, { key: k }); host.querySelector('svg[data-module="player"] g[data-act="level"]').dispatchEvent(e); };
  key('ArrowUp'); assert.equal(player.db, 0.5, 'arrow up: half a dB');
  key('ArrowDown'); key('ArrowDown'); assert.equal(player.db, -0.5);
  // the meters show the signal: the panel's bars and the header's
  player.db = 0; E.message({ type: 'level', slot: player.slot, db: 0 });
  run(E, 400);
  const hs = (s) => s.bars.map((b) => +b.getAttribute('height'));
  assert.ok(hs(player).every((x) => x > 0), `the panel's meters: ${hs(player)}`);
  assert.ok(player.meters.every((m) => parseFloat(m.style.width) > 0), 'the header\'s meters');
  const loud = hs(player)[0];
  drag(host, 'player', 'level', [0.5, 0.2]);
  run(E, 400);
  assert.ok(hs(player).every((x) => x > 0) && hs(player)[0] < loud, 'quieter, and still showing');
  await rack.destroy();
});

await check('dragging the Speaker\'s fader sets the master volume, and its meters still show the signal', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&cables=p.outL-s.inL.0,p.outR-s.inR.1'));
  const E = await start(rack);
  const speaker = slotOf(rack, 'speaker');
  assert.equal(host.querySelectorAll('input[data-act="master"]').length, 0, 'no master slider');
  const R = rack.internal;
  assert.equal(R.gain, -6, 'the default');
  drag(host, 'speaker', 'master', [0.5, 0.5]);
  near(R.gain, -40 + 46 * 0.5, 0.26, 'the volume at half the travel');
  near(E.gain, 10 ** (R.gain / 20), 1e-9, 'the worklet has it');
  drag(host, 'speaker', 'master', [0.5, 1]);
  assert.equal(R.gain, 6);
  drag(host, 'speaker', 'master', [0.5, 0]);
  assert.equal(R.gain, -40);
  host.querySelector('svg[data-module="speaker"] g[data-act="master"]').dispatchEvent(new Event('dblclick'));
  assert.equal(R.gain, -6, 'a double-click: -6 dB');
  assert.equal(host.querySelector('svg[data-module="speaker"] text[data-act="master-value"]').textContent, '-6.0 dB', 'the value under the meters');
  run(E, 400);
  assert.ok(speaker.bars.every((b) => +b.getAttribute('height') > 0), 'the master meters show the signal');
  // muted: the value says so, the volume is kept
  await rack.destroy();
});

await check('dragging the LFO\'s fader sets its speed, and its meters still show its signal', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  const lfo = await rack.addModule('lfo');
  const E = await start(rack);
  const s = rack.internal.row.find((x) => x.slot === lfo);
  assert.equal(host.querySelectorAll('input[data-act="speed"]').length, 0, 'no speed slider');
  assert.equal(s.hz, 0.5);
  drag(host, 'lfo', 'speed', [0.5, 1]);
  assert.equal(s.hz, 20, 'the top: 20 Hz');
  assert.equal(E.slots.get(lfo).hz, 20, 'the worklet has it');
  drag(host, 'lfo', 'speed', [0.5, 0]);
  assert.equal(s.hz, 0.01, 'the bottom: 0.01 Hz');
  drag(host, 'lfo', 'speed', [0.5, 0.5]);
  near(s.hz, Math.sqrt(0.01 * 20), 0.01, 'half way: the middle of the log range');
  assert.equal(rack.state().lfos[0].hz, s.hz, 'it is in the state');
  assert.equal(host.querySelector('svg[data-module="lfo"] text[data-act="speed-value"]').textContent, `${s.hz.toFixed(2)} Hz`, 'the value under the meters');
  host.querySelector('svg[data-module="lfo"] g[data-act="speed"]').dispatchEvent(new Event('dblclick'));
  assert.equal(s.hz, 0.5, 'a double-click: 0.5 Hz');
  // the meters follow the LFO: a fast one moves them
  drag(host, 'lfo', 'speed', [0.5, 0.9]);
  const seen = new Set();
  for (let i = 0; i < 200; i++) { run(E, 1); seen.add(Math.round(parseFloat(s.meters[0].style.width))); }
  assert.ok(seen.size > 5, `the header's meter moves (${seen.size} values)`);
  assert.ok(s.bars.every((b) => +b.getAttribute('height') >= 0) && new Set(s.bars.map((b) => b.getAttribute('height'))).size >= 1, 'the panel\'s meters');
  assert.ok(Math.max(...s.bars.map((b) => +b.getAttribute('height'))) > 0, 'and show it');
  await rack.destroy();
});

if (failures) { console.log(`rack-panels: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`rack-panels: ok (${checks} checks: three header rows of one height in every device and module, the device menu on the title, the LFO's outs and tap button, the Player, Speaker and LFO faders over their meters)`);
// the rack's audio timers keep node alive
process.exit(0);
