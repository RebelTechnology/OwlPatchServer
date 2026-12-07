#!/usr/bin/env node
// The rack's panels and meters, in node with a stub DOM (test/dom-stub.mjs; ci/quick.d/19-rack-ui.sh). No browser, no
// audio device, no network; about a second.
//
// - The level meters are green at moderate levels, yellow and orange only near full scale, and red only after a
//   level above 0 dBFS, until the hold time has passed.
//   Only the part of a bar over a threshold takes its colour.
// - The device menu offers the Modular, Lich, Genius, Magus, Witch, Generic, in that order, and the Modular is the
//   rack's default device.
// - On the Generic device the selection highlights of a knob and the jack under it do not overlap.
// - While a parameter is assigned to an encoder (Magus: turning encoder R; Genius: a click), the encoders that
//   already have a parameter are not highlighted.
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { install } from './dom-stub.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RACK = path.join(ROOT, 'spa/src/rack');
const dom = install();
globalThis.AudioContext = class {
  constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
  async resume() {} async suspend() {} async close() { this.state = 'closed'; }
};
globalThis.AudioWorkletNode = class {
  constructor() { this.port = { postMessage() {}, onmessage: null }; }
  connect() {} disconnect() {}
};

const { createRack } = await import(path.join(RACK, 'index.js'));
const { DEVICE_ORDER } = await import(path.join(RACK, 'rack-component.js'));
const { meterColour, meterBands, CLIP_HOLD_MS } = await import(path.join(RACK, 'meter.js'));
const { specOf, DEVICE_ORDER: PAGE_ORDER } = await import(path.join(ROOT, 'spa/src/containers/RackPage/libraryCatalogue.js'));

const patch = specOf({ _id: 'p1', name: 'Eight', seoName: 'Eight', author: { name: 'Someone' }, description: 'Eight knobs.', jsAvailable: true,
  parameters: Array.from({ length: 8 }, (_, i) => ({ id: i, name: `P${i}`, io: 'input', type: 'float' })) });
const catalogue = {
  list: async () => [{ ref: { model: patch.model }, name: patch.model, spec: patch }],
  describe: async () => patch,
  code: async () => '/* build */',
  refOf: () => ({ model: patch.model }),
};

let failures = 0, checks = 0;
const check = async (what, fn) => {
  checks++;
  try { await fn(); } catch (err) { failures++; console.log(`rack-ui: FAIL ${what}: ${err.message}`); }
};

let clock = 1000;
async function make(devices = DEVICE_ORDER) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const rack = createRack(host, { catalogue, devices, now: () => clock, media: () => ({ matches: false }), workletUrl: 'test://owl-worklet.js' });
  await rack.ready;
  return { host, rack };
}
const panelOf = (host, slot) => host.querySelectorAll('svg.rack-panel').find((e) => +e.dataset.slot === slot);

// ---------------------------------------------------------------- the meters

await check('the meter colours by level, red only above 0 dBFS and for the hold time', () => {
  const at = (peak, t = 0, clip) => meterColour(peak, t, clip);
  assert.equal(at(0.001).colour, 'green');
  assert.equal(at(0.1).colour, 'green');   // -20 dBFS
  assert.equal(at(0.3).colour, 'green');   // -10.5 dBFS
  assert.equal(at(0.6).colour, 'yellow');  // -4.4 dBFS
  assert.equal(at(0.9).colour, 'orange');  // -0.9 dBFS
  assert.equal(at(1).colour, 'orange');    // 0 dBFS exactly is not above it
  let r = at(1.2, 100);
  assert.equal(r.colour, 'red');
  assert.equal(meterColour(0.1, 100 + CLIP_HOLD_MS - 1, r.clipAt).colour, 'red');
  assert.equal(meterColour(0.1, 100 + CLIP_HOLD_MS, r.clipAt).colour, 'green');
  assert.equal(meterColour(0.9, 100 + CLIP_HOLD_MS, r.clipAt).colour, 'orange');
});

await check('the meter bands: green up to -6 dBFS, yellow to -3, orange (red while clipping) above', () => {
  const text = (fill, clip) => meterBands(fill, clip).map((b) => `${b.colour} ${+b.from.toFixed(3)}-${+b.to.toFixed(3)}`).join(' ');
  assert.equal(text(0), '');
  assert.equal(text(0.5), 'green 0-0.5');
  assert.equal(text(0.9), 'green 0-0.9');
  assert.equal(text(0.92), 'green 0-0.9 yellow 0.9-0.92');
  assert.equal(text(0.95), 'green 0-0.9 yellow 0.9-0.95');
  assert.equal(text(1), 'green 0-0.9 yellow 0.9-0.95 orange 0.95-1');
  assert.equal(text(1, true), 'green 0-0.9 yellow 0.9-0.95 red 0.95-1');
  assert.equal(text(0.5, true), 'green 0-0.5');
});

await check('the rack meters: only the part of a bar over a threshold is yellow, orange or red', async () => {
  const { rack } = await make();
  const dev = await rack.addDevice({ device: 'Modular', patch: { model: patch.model } });
  const spk = await rack.addModule('speaker');
  const R = rack.internal;
  const d = R.row.find((s) => s.slot === dev), sp = R.row.find((s) => s.slot === spk);
  const level = (el) => el.getAttribute('data-level');
  const bands = (el) => el.getAttribute('data-bands');
  // the speaker's bars, each three rects: the colour and the extent (fractions of the 40 unit scale) of those drawn
  const parts = (s, c) => s.barParts[c].map((r) => ({ colour: level(r), from: +(((90 - (+r.getAttribute('y') + +r.getAttribute('height'))) / 40).toFixed(3)), to: +(((90 - +r.getAttribute('y')) / 40).toFixed(3)), h: +r.getAttribute('height') }))
    .filter((p) => p.h > 0).map((p) => `${p.colour} ${p.from}-${p.to}`).join(' ');
  const show = (devPeak, master) => { d.peak = devPeak; sp.peak = master; R.api.showMeters(master); };
  // the header bar's gradient, as the stops of its colours (a fraction of the bar's own width)
  const stops = (el) => [...el.style.background.matchAll(/#([0-9a-f]{6}) ([\d.]+)% ([\d.]+)%/g)].map((m) => ({ '22c55e': 'green', eab308: 'yellow', f97316: 'orange', ef4444: 'red' }[m[1]] + ` ${+m[2]}-${+m[3]}`)).join(' ');

  clock = 1000;
  show([0.1, 0.3], [0.1, 0.3]);
  assert.deepEqual(d.meters.map(level), ['green', 'green'], 'moderate levels');
  assert.deepEqual(d.meters.map(bands), ['green 0-0.667', 'green 0-0.826'].map((t) => t), 'one green part');
  assert.equal(stops(d.meters[0]), 'green 0-100');
  assert.equal(parts(sp, 0), 'green 0-0.667');
  show([0.6, 0.9], [0.6, 0.9]);
  assert.deepEqual(d.meters.map(level), ['yellow', 'orange'], 'the top colour near the peak');
  // 0.6 is -4.4 dBFS: green up to -6, the rest yellow; 0.9 is -0.9 dBFS: green, yellow, and orange only above -3
  assert.equal(bands(d.meters[0]), 'green 0-0.9 yellow 0.9-0.926');
  assert.equal(bands(d.meters[1]), 'green 0-0.9 yellow 0.9-0.95 orange 0.95-0.985');
  assert.equal(stops(d.meters[1]), 'green 0-91.39 yellow 91.39-96.47 orange 96.47-100', 'a gradient with hard stops at the thresholds');
  assert.equal(parts(sp, 0), 'green 0-0.9 yellow 0.9-0.926');
  assert.equal(parts(sp, 1), 'green 0-0.9 yellow 0.9-0.95 orange 0.95-0.985');
  show([1.3, 0.55], [0.2, 1.5]);
  assert.deepEqual(d.meters.map(level), ['red', 'yellow'], 'above 0 dBFS');
  assert.equal(bands(d.meters[0]), 'green 0-0.9 yellow 0.9-0.95 red 0.95-1', 'red only above the orange threshold');
  assert.equal(parts(sp, 0), 'green 0-0.767');
  assert.equal(parts(sp, 1), 'green 0-0.9 yellow 0.9-0.95 red 0.95-1');
  clock += CLIP_HOLD_MS - 10;
  show([0.2, 0.2], [0.2, 0.2]);
  assert.deepEqual(d.meters.map(level), ['red', 'green'], 'still held');
  assert.equal(bands(d.meters[0]), 'green 0-0.767', 'the held red is on no part of a quiet bar');
  clock += 20;
  show([0.2, 0.2], [0.2, 0.2]);
  assert.deepEqual(d.meters.map(level), ['green', 'green'], 'cleared after the hold');
  assert.equal(parts(sp, 1), 'green 0-0.767');
  await rack.destroy();
});

// ---------------------------------------------------------------- the device order and default

await check('the devices in order, the Modular the default', async () => {
  const want = ['Modular', 'Lich', 'Genius', 'Magus', 'Witch', 'Generic'];
  assert.deepEqual(DEVICE_ORDER, want);
  assert.deepEqual(PAGE_ORDER, want);
  const { host, rack } = await make();
  const dev = await rack.addDevice({ device: 'Witch', patch: { model: patch.model } });
  const menu = host.querySelector('.head-row-1 .head-menu');
  assert.deepEqual(menu.querySelectorAll('button').map((x) => x.dataset.act.replace(/^device-/, '')), want, "a device's menu");
  assert.deepEqual(host.querySelector('[data-part="addMenu"]').querySelectorAll('button').map((b) => b.dataset.act).filter((a) => /^add-/.test(a || '')).slice(0, 6),
    want.map((d) => `add-${d}`), 'the Add menu');
  await rack.destroy();
  // a rack made from nothing but a patch (a link naming no device) gets the first device offered
  const b = await make();
  await b.rack.load({ devices: [{ patch: patch.model }] });
  assert.deepEqual(b.rack.slots().filter((s) => s.kind === 'device').map((s) => s.device), ['Modular'], 'the default device');
  assert.equal(dev !== undefined, true);
  await b.rack.destroy();
});

// ---------------------------------------------------------------- the Generic device's highlights

await check('Generic: the knob\'s and the jack\'s highlights do not overlap', async () => {
  const { host, rack } = await make();
  const slot = await rack.addDevice({ device: 'Generic', patch: { model: patch.model } });
  const svg = panelOf(host, slot);
  const halos = svg.querySelectorAll('g').filter((g) => g.querySelector('circle.halo')).map((g) => {
    const c = g.querySelector('circle.halo');
    return { cls: g.className, x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: +c.getAttribute('r') };
  });
  const knobs = halos.filter((h) => /\bknob\b/.test(h.cls)), jacks = halos.filter((h) => /\bjack\b/.test(h.cls));
  assert.equal(knobs.length, 8, 'a halo on every knob');
  assert.ok(jacks.length >= 8, 'a halo on every CV in');
  const stroke = 0.8; // the halo's line, style.css .halo
  let pairs = 0;
  for (const k of knobs) for (const j of jacks) {
    const gap = Math.hypot(k.x - j.x, k.y - j.y) - k.r - j.r - stroke;
    if (Math.hypot(k.x - j.x, k.y - j.y) < 30) { pairs++; assert.ok(gap > 0, `knob (${k.x}, ${k.y}, r ${k.r}) and jack (${j.x}, ${j.y}, r ${j.r}) overlap by ${-gap.toFixed(2)} mm`); }
  }
  assert.ok(pairs >= 8, `${pairs} neighbouring pairs`);
  // and smaller than the other devices' (a knob's 4 mm cap, its halo no more than 1 mm past it)
  assert.ok(knobs.every((k) => k.r <= 5), `the knob halos are ${knobs.map((k) => k.r)}`);
  await rack.destroy();
});

// ---------------------------------------------------------------- assigning to an encoder

const lit = (svg) => svg.querySelectorAll('g.encoder').filter((g) => g.classList.contains('hl')).map((g) => g.dataset.slot);
const sels = (R, slot) => R.row.find((s) => s.slot === slot).panel.selection;
const ev = (type, props) => { const e = new Event(type); for (const [k, v] of Object.entries({ preventDefault() {}, ...props })) Object.defineProperty(e, k, { value: v, configurable: true }); return e; };
function wheel(g, dy) { g.dispatchEvent(ev('wheel', { deltaY: dy })); }

await check('Magus: no highlight on the mapped encoders while a parameter is assigned', async () => {
  const { host, rack } = await make();
  const slot = await rack.addDevice({ device: 'Magus', patch: { model: patch.model } });
  const svg = panelOf(host, slot), R = rack.internal;
  const r = svg.querySelectorAll('g.encoder').find((g) => g.dataset.slot === 'R');
  assert.ok(r, 'encoder R');
  let shared = 0;
  r.dispatchEvent(new Event('pointerenter')); // the pointer is on encoder R, as when turning it
  for (let i = 0; i < 10; i++) {
    wheel(r, -1); // turning R chooses encoder L's parameter
    const sel = sels(R, slot);
    const others = [1, 2, 3, 4].filter((k) => sel[k] && sel.L && sel[k] === sel.L);
    if (others.length) shared++;
    const on = lit(svg);
    assert.ok(on.every((k) => k === 'L' || k === 'R'), `step ${i}: encoders ${on} lit while assigning ${sel.L && sel.L.name}`);
    assert.ok(on.includes('L') && on.includes('R'), `step ${i}: the assigned encoder L and R lit (${on})`);
  }
  assert.ok(shared > 0, 'a parameter some other encoder has was assigned');
  await rack.destroy();
});

await check('Genius: no highlight on the other encoder while a parameter is assigned', async () => {
  const { host, rack } = await make();
  const slot = await rack.addDevice({ device: 'Genius', patch: { model: patch.model } });
  const svg = panelOf(host, slot), R = rack.internal;
  const e1 = svg.querySelectorAll('g.encoder').find((g) => g.dataset.slot === '1');
  assert.ok(e1, 'encoder 1');
  let shared = 0;
  e1.dispatchEvent(new Event('pointerenter'));
  for (let i = 0; i < 8; i++) {
    // a short click chooses encoder 1's next parameter
    e1.dispatchEvent(ev('pointerdown', { clientY: 0, timeStamp: 0, pointerId: 1 }));
    e1.dispatchEvent(ev('pointerup', { clientY: 0, timeStamp: 50, pointerId: 1 }));
    const sel = sels(R, slot);
    if (sel[2] && sel[2] === sel[1]) shared++;
    const on = lit(svg);
    assert.ok(on.every((k) => k === '1'), `click ${i}: encoders ${on} lit while assigning`);
  }
  assert.ok(shared > 0, 'a parameter the other encoder has was assigned');
  await rack.destroy();
});

if (failures) { console.log(`rack-ui: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`rack-ui: ok (${checks} checks: the meter colours, the device order and default, the Generic highlights, the encoder assignment highlights)`);
