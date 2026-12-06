#!/usr/bin/env node
// The rack component's layout and keyboard Add, in node with a stub DOM (test/dom-stub.mjs; ci/quick.d/19-rack-layout.sh).
// No browser, no audio device, no network; about a second.
//
// - issue88: devices of different heights side by side (a Witch's 94 mm box, a Lich's and a Genius's 128.5 mm Eurorack
//   panels, the modules) have every panel's top at one y, the panels 4 mm apart in row order, the header strips'
//   tops on one line, the row SVG as tall as the tallest panel; a reorder keeps it. Narrow (stacked) rows are
//   unchanged: each panel under the one before.
// - issue89: a keyboard added is patched from its MIDI out to the first free USB socket in the row's order (a device's
//   USB A before its USB B): with one device, to it; with its socket taken, to the next device's; with every socket
//   taken, with no device or with only a Magus (no USB socket), no cable; named in the Add's notice; the cable is
//   in the state and the link; a restored link adds none.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { install } from './dom-stub.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RACK = path.join(ROOT, 'spa/src/rack');
const FIX = path.join(ROOT, 'test/fixtures/synthetic');
const dom = install();
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {} async suspend() {} async close() { this.state = 'closed'; }
};
globalThis.AudioWorkletNode = class {
  constructor() { this.port = { postMessage() {}, onmessage: null }; }
  connect() {} disconnect() {}
};

const { createRack, parseRack, formatRack } = await import(path.join(RACK, 'index.js'));
const { specOf } = await import(path.join(ROOT, 'spa/src/containers/RackPage/libraryCatalogue.js'));

const gain = specOf(JSON.parse(fs.readFileSync(path.join(FIX, 'api/patch-synthetic_rack_gain.json'), 'utf8')).result);
const catalogue = {
  list: async () => [{ ref: { model: gain.model }, name: gain.model, spec: gain }],
  describe: async () => gain,
  code: async () => '/* build */',
  refOf: () => ({ model: gain.model }),
};
const DEVICES = ['Witch', 'Modular', 'Lich', 'Genius', 'Magus'];
const link = (text) => parseRack(text).state;

let failures = 0, checks = 0;
const check = async (what, fn) => {
  checks++;
  try { await fn(); } catch (err) { failures++; console.log(`rack-layout: FAIL ${what}: ${err.message}`); }
};

async function make(narrow = false) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const rack = createRack(host, { catalogue, devices: DEVICES, media: () => ({ matches: narrow }), workletUrl: 'test://owl-worklet.js' });
  await rack.ready;
  return { host, rack };
}
const devs = (rack) => rack.slots().filter((s) => s.kind === 'device').map((s) => s.slot);
const num = (el, a) => +el.getAttribute(a);
const panels = (host) => host.querySelectorAll('svg.rack-panel').map((e) => ({ slot: +e.dataset.slot, x: num(e, 'x'), y: num(e, 'y'), w: num(e, 'width'), h: num(e, 'height') }));

// ---------------------------------------------------------------- issue88: the tops aligned

await check('side by side: panels of different heights top-aligned, 4 mm apart, the headers on one line', async () => {
  const { host, rack } = await make(false);
  await rack.load(link('v=2&rack=Witch:Synthetic_Rack_Gain,Lich:Synthetic_Rack_Gain,Genius:Synthetic_Rack_Gain'));
  await rack.addModule('keyboard');
  await rack.addModule('sequencer');
  const R = rack.internal;
  R.api.layoutRow();
  const ps = panels(host);
  assert.equal(ps.length, R.row.length, `${ps.length} panels for ${R.row.length} slots`);
  const hs = new Set(ps.map((p) => p.h));
  assert.ok(hs.size > 1, `the panels all ${[...hs]} mm tall`);
  for (const p of ps) assert.ok(Math.abs(p.y - ps[0].y) < 1e-6, `a top at ${p.y}, the first at ${ps[0].y}`);
  for (let i = 1; i < ps.length; i++) assert.ok(Math.abs(ps[i].x - (ps[i - 1].x + ps[i - 1].w + 4)) < 0.01, `panel ${i} at x ${ps[i].x}, not 4 mm after panel ${i - 1}`);
  const tops = new Set(R.row.map((s) => s.col.style.top));
  assert.equal(tops.size, 1, `the header strips' tops: ${[...tops]}`);
  const vb = R.svg.getAttribute('viewBox').split(' ').map(Number);
  assert.ok(vb[3] >= ps[0].y + Math.max(...hs), `the row SVG is ${vb[3]} mm tall, the tallest panel ends at ${ps[0].y + Math.max(...hs)}`);
  // a reorder keeps the tops
  R.api.moveSlot(devs(rack)[0], 1);
  const ps2 = panels(host);
  for (const p of ps2) assert.ok(Math.abs(p.y - ps2[0].y) < 1e-6, `after a move: a top at ${p.y}, the first at ${ps2[0].y}`);
  await rack.destroy();
});

await check('stacked (narrow): each panel under the one before it, at x 0', async () => {
  const { host, rack } = await make(true);
  await rack.load(link('v=2&rack=Witch:Synthetic_Rack_Gain,Lich:Synthetic_Rack_Gain'));
  rack.internal.api.layoutRow();
  const ps = panels(host);
  assert.ok(ps.length >= 2);
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i].x === 0 && ps[i].y >= ps[i - 1].y + ps[i - 1].h, `panel ${i} not under panel ${i - 1}`);
  await rack.destroy();
});

// ---------------------------------------------------------------- issue89: the keyboard's USB cable

await check('a keyboard added is patched from its MIDI out to the first free USB socket', async () => {
  const { rack } = await make(false);
  const notices = [];
  rack.addEventListener('notice', (e) => notices.push(e.detail.text));
  const kbCables = (kb) => rack.internal.cables.filter((k) => k.from.build === kb || k.to.build === kb).map((k) => [k.from.jack, k.to.build, k.to.jack]);

  // one device (the Witch: USB B its only socket)
  await rack.load(link('v=2&rack=Witch:Synthetic_Rack_Gain'));
  let [witch] = devs(rack);
  const k0 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k0), [['midi', witch, 'usbB']], 'one device');
  assert.match(notices.at(-1), /^Added the keyboard; cables: .*USB B/);
  // the cable is in the link, and loading the link keeps it and adds none
  const text = formatRack(rack.state(), DEVICES);
  assert.match(text, /&keys=0:100&cables=k\.midi-0\.usbB\.\d+$/);
  await rack.load(link(text));
  [witch] = devs(rack);
  assert.deepEqual(rack.internal.cables.map((k) => [k.from.jack, k.to.build, k.to.jack]), [['midi', witch, 'usbB']], "the link's cable");

  // the Witch's socket taken: the next keyboard goes to the Lich, its USB A, then its USB B, then none
  const lich = await rack.addDevice({ device: 'Lich', patch: { model: gain.model } });
  const k1 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k1), [['midi', lich, 'usbA']], "the Witch's socket taken");
  const k2 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k2), [['midi', lich, 'usbB']], "the Lich's USB A taken");
  const k3 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k3), [], 'every socket taken');
  assert.match(notices.at(-1), /^Added the keyboard( \d+)?\.$/);

  // a socket taken by a sequencer's cable counts too
  await rack.load(link('v=2&rack=Lich:Synthetic_Rack_Gain'));
  const [l2] = devs(rack);
  const q = await rack.addModule('sequencer');
  rack.connect({ slot: q, jack: 'midi' }, { slot: l2, jack: 'usbA' });
  const k4 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k4), [['midi', l2, 'usbB']], "a sequencer's cable on the USB A");

  // no device, and a Magus (no USB socket): no cable
  await rack.load(link('v=2&rack='));
  assert.deepEqual(devs(rack), []);
  const k5 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k5), [], 'no device');
  assert.match(notices.at(-1), /^Added the keyboard( \d+)?\.$/);
  await rack.load(link('v=2&rack=Magus:Synthetic_Rack_Gain'));
  const k6 = await rack.addModule('keyboard');
  assert.deepEqual(kbCables(k6), [], 'a Magus has no USB socket');
  await rack.destroy();
});

if (failures) { console.log(`rack-layout: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`rack-layout: ok (${checks} checks: the row top-aligned, the stacked row, the keyboard's USB cable)`);
