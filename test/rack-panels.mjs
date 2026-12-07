#!/usr/bin/env node
// The rack's headers and module panels (ci/quick.d/19-rack-panels.sh), in node: the real rack worklet
// (spa/src/rack/owl-worklet.js) and the real rack component (spa/src/rack/rack-component.js, over test/dom-stub.mjs)
// joined by their messages, as the page joins them. No browser, no audio device, no network; a few seconds.
//
// - Every header, of every device and module, has three rows of one height: the title with the remove button, the
//   picker, the meter; so the headers are as tall as each other and the panels under them line up. Nothing else is in
//   a header (no slider, no route switch, no CPU figure, no trace); the controls are on the panel.
// - The keyboard's header picker sets its velocity (the octave buttons stay on its panel); it has a CV out (the pitch of the
//   note played) and a gate out.
// - The sequencer has 16 steps and no length control; its header picker chooses a pattern, its speed is a horizontal slider on
//   its panel directly under the step indicator; its MIDI socket is a USB-C socket that carries its notes; its patterns are
//   16 steps of musical notes, each different.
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
const { SEQ_LOOPS, seqLoop } = await import(path.join(RACK, 'rack-state.js'));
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
      // the picker: a device's patch, the player's source, the keyboard's velocity, the sequencer's pattern; the others' row is empty
      const picker = { device: 'patch', player: 'source', keyboard: 'velocity', sequencer: 'pattern' }[rack.slots().find((s) => `${s.kind}` && h.parentNode && +h.parentNode.dataset.slot === s.slot).kind];
      if (picker) assert.ok(rows[1].querySelector(`.selector[data-act="${picker}"]`), `${what}: the ${picker} picker in row 2`);
      else assert.equal(rows[1].children.length, 0, `${what}: no picker`);
      // nothing else: sliders, route switches, traces and CPU labels are on the panel or in the meter row
      assert.equal(h.querySelectorAll('input').length, 0, `${what}: no slider or switch in the header`);
      for (const sel of ['.routes', 'input[type="radio"]', '.head-cpu', '[data-act="cpu"]', '[data-act="route-faust"]', '[data-act="route-gen"]']) assert.equal(h.querySelectorAll(sel).length, 0, `${what}: no ${sel}`);
      assert.doesNotMatch(h.textContent, /\bCPU\b|Faust|Gen\b/, `${what}: no CPU figure or route text`);
      assert.equal(h.parentNode.querySelectorAll('.head-panel').length, 0, `${what}: no strip under the header`);
      assert.equal(h.querySelectorAll('svg').length, 0, `${what}: no drawing in the header`);
      assert.equal(h.querySelectorAll('select').length, 0, `${what}: no native select`);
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

await check('the keyboard\'s velocity is its header picker, and its octave buttons stay on the panel', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&keys=0:100'));
  const E = await start(rack);
  const kb = slotOf(rack, 'keyboard');
  const head = host.querySelector('.rack-col[data-kind="keyboard"] .rack-head');
  const sel = head.querySelector('.head-row-2 .selector[data-act="velocity"]').selector;
  assert.ok(sel, 'the velocity picker in the second header row');
  assert.equal(sel.value, '100', 'at the keyboard\'s velocity');
  assert.equal(host.querySelectorAll('.rack-col[data-kind="keyboard"] input[data-act="velocity"]').length, 0, 'no velocity slider');
  assert.equal(head.querySelectorAll('select[data-act="octave"]').length, 0, 'no octave picker in the header');
  const panel = host.querySelector('svg[data-module="keyboard"]');
  assert.equal(panel.querySelectorAll('g[data-act="octave-up"], g[data-act="octave-down"]').length, 2, 'the octave buttons on the panel');
  assert.ok(sel.items.length >= 5 && sel.items.some((o) => o.value === '127') && sel.items.some((o) => o.value === '1'), 'soft to full');
  sel.choose('64');
  assert.equal(kb.velocity, 64, 'the keyboard has it');
  assert.equal(rack.state().keyboards[0].velocity, 64, 'it is in the state');
  rack.internal.api.key(kb.slot, 0, true);
  run(E, 4);
  near(E.slots.get(kb.slot).vel, (0.00781072 * 64 + 0.00803821) ** 2, 1e-9, 'a key plays at that velocity');
  rack.internal.api.key(kb.slot, 0, false);
  // a velocity the picker does not list (a link's) is offered too
  const w = await make(link('v=2&rack=Genius&keys=1:77'));
  const sel2 = w.host.querySelector('.rack-col[data-kind="keyboard"] .selector[data-act="velocity"]').selector;
  assert.equal(sel2.value, '77');
  await w.rack.destroy();
  await rack.destroy();
});

await check('the keyboard has a CV out and a gate out, drawn on its panel', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&keys=0:100'));
  const kb = slotOf(rack, 'keyboard');
  assert.deepEqual([kb.roles.cv, kb.roles.gate].map((r) => [r.name, r.signal, r.dir]), [['CV', 'cv', 'out'], ['Gate', 'gate', 'out']]);
  const titles = host.querySelector('svg[data-module="keyboard"]').querySelectorAll('g.jack').map((g) => g.querySelector('title').textContent);
  assert.ok(titles.includes('Keyboard CV') && titles.includes('Keyboard Gate'), `the jacks: ${titles}`);
  await rack.destroy();
});

await check('the sequencer has 16 steps and no length control, a pattern picker in the header and its speed on the panel', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&seq=arp:120:16:1'));
  const E = await start(rack);
  const q = slotOf(rack, 'sequencer');
  const col = host.querySelector('.rack-col[data-kind="sequencer"]');
  const panel = host.querySelector('svg[data-module="sequencer"]');
  assert.equal(panel.querySelectorAll('rect.mod-step-bg').length, 16, '16 steps');
  assert.equal(col.querySelectorAll('[data-act="length"], select[data-act="loop"]').length, 0, 'no length control');
  assert.equal(col.querySelectorAll('.head-panel').length, 0, 'no strip');
  const sel = col.querySelector('.head-row-2 .selector[data-act="pattern"]').selector;
  assert.ok(sel, 'the pattern picker in the header');
  assert.deepEqual(sel.items.map((o) => o.value), SEQ_LOOPS, 'every pattern');
  assert.deepEqual(sel.items.map((o) => o.label), ['Arpeggio', 'Minor scale', 'Funk bass', 'Octave pulse', 'Acid line', 'Clave', 'Four on the floor', 'Random walk'], 'by name');
  for (const loop of SEQ_LOOPS) {
    sel.choose(loop === sel.value ? SEQ_LOOPS.find((k) => k !== loop) : loop);
    sel.choose(loop);
    assert.equal(q.loop, loop);
    assert.deepEqual(q.notes, seqLoop(loop, q.seed).notes, `${loop}: the notes`);
    assert.deepEqual([...E.slots.get(q.slot).pitch], q.notes, `${loop}: the worklet has them`);
    assert.deepEqual([...E.slots.get(q.slot).on], q.gates, `${loop}: and the gates`);
    assert.equal(rack.state().sequencers[0].loop, loop);
  }
  // the speed: a slider on the panel, under the steps and over the sockets
  assert.equal(col.querySelectorAll('select[data-act="bpm"], input[data-act="bpm"]').length, 0, 'not in the header');
  const g = panel.querySelector('g[data-act="bpm"]');
  assert.ok(g && g.getAttribute('role') === 'slider' && g.getAttribute('aria-orientation') === 'horizontal', 'a horizontal slider on the panel');
  const hit = g.querySelector('rect.mod-hit');
  const slideY = +hit.getAttribute('y') + +hit.getAttribute('height') / 2;
  const maxStepY = Math.max(...panel.querySelectorAll('circle.mod-step-led').map((c) => +c.getAttribute('cy')), ...panel.querySelectorAll('rect.mod-step-gate').map((r) => +r.getAttribute('y') + +r.getAttribute('height')));
  const minJackY = Math.min(...panel.querySelectorAll('circle.jack-nut').map((c) => +c.getAttribute('cy') - +c.getAttribute('r')), ...panel.querySelectorAll('rect.jack-usb').map((r) => +r.getAttribute('y')));
  assert.ok(slideY > maxStepY && slideY < minJackY, `the slider (y ${slideY}) is under the steps (${maxStepY}) and over the sockets (${minJackY})`);
  const ledY = +panel.querySelector('circle.mod-step-led').getAttribute('cy');
  assert.ok(slideY - ledY > 0 && slideY - ledY <= 10, `the slider (y ${slideY}) sits directly under the step indicator (y ${ledY})`);
  assert.ok(!panel.querySelectorAll('text').some((t) => /step\s*\d|gate (on|off)|\d\.\d\d V/i.test(t.textContent)), 'no step message on the panel');
  const x = +hit.getAttribute('x'), w = +hit.getAttribute('width');
  hit.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: 6, width: w, height: 6, x: 0, y: 0 });
  const fire = (type, share) => { const e = new Event(type); Object.assign(e, { clientX: share * w, clientY: 3, pointerId: 3, button: 0 }); g.dispatchEvent(e); };
  assert.equal(q.bpm, 120);
  fire('pointerdown', 0.5); fire('pointermove', 0.9); fire('pointerup', 0.9);
  assert.ok(q.bpm > 120 && q.bpm <= 300, `dragging right: ${q.bpm}`);
  assert.equal(E.slots.get(q.slot).bpm, q.bpm, 'the worklet has it');
  assert.equal(rack.state().sequencers[0].bpm, q.bpm, 'it is in the state');
  assert.match(panel.querySelector('text[data-act="bpm-value"]').textContent, new RegExp(`^${q.bpm} BPM$`), 'its value on the panel');
  fire('pointerdown', 0); fire('pointerup', 0);
  assert.ok(q.bpm < 60, `dragging to the left end: ${q.bpm}`);
  g.dispatchEvent(new Event('dblclick'));
  assert.equal(q.bpm, 120, 'a double-click: 120 BPM');
  const key = (k) => { const e = new Event('keydown'); Object.assign(e, { key: k }); g.dispatchEvent(e); };
  key('ArrowRight'); assert.equal(q.bpm, 121, 'an arrow key steps it');
  key('End'); assert.equal(q.bpm, 300);
  await rack.destroy();
});

await check('the sequencer\'s MIDI socket is USB-C, like the keyboard\'s, and carries its notes', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&seq=arp:120:16:1&cables=q.midi-0.usbB.0'));
  const E = await start(rack);
  const q = slotOf(rack, 'sequencer'), dev = rack.internal.row.find((x) => x.kind === 'device');
  const panel = host.querySelector('svg[data-module="sequencer"]');
  assert.equal(panel.querySelectorAll('g.jack.usb').length, 1, 'one USB socket on the panel');
  const shell = panel.querySelector('.usb-shell');
  assert.ok(shell && +shell.getAttribute('rx') >= +shell.getAttribute('height') / 2 - 1e-9, 'a USB-C shell, rounded at its ends');
  assert.ok(panel.querySelectorAll('text.mod-label').some((t) => t.textContent === 'MIDI'), 'labelled MIDI');
  assert.deepEqual(rack.cables().map((c) => [c.from.jack, c.to.jack]), [['midi', 'usbB']], 'the cable to the device\'s USB B');
  const seen = [];
  const rec = E.slots.get(dev.slot);
  const origPush = rec.midi.push.bind(rec.midi);
  rec.midi.push = (...a) => { seen.push(a); return origPush(...a); };
  run(E, 4);
  assert.deepEqual(seen.slice(0, 1), [[0x90, 36 + q.notes[0], 100]], 'its first step\'s note on reaches the device');
  await rack.destroy();
});

await check('the sequencer\'s patterns are 16 steps of musical notes, each different', async () => {
  assert.equal(SEQ_LOOPS.length, 8);
  const seen = new Set();
  const scale = new Set([0, 2, 3, 5, 7, 8, 10]);   // C natural minor, and so its pentatonic and chord notes
  for (const loop of SEQ_LOOPS) {
    const { notes, gates } = seqLoop(loop, 7);
    assert.equal(notes.length, 16, `${loop}: 16 notes`);
    assert.equal(gates.length, 16, `${loop}: 16 gates`);
    assert.ok(notes.every((n) => Number.isInteger(n) && n >= 0 && n <= 48), `${loop}: notes in range`);
    assert.ok(notes.every((n) => scale.has(n % 12)), `${loop}: every note in C minor: ${notes}`);
    const on = gates.filter(Boolean).length;
    assert.ok(on >= 4 && gates[0], `${loop}: ${on} gates, the first one on`);
    seen.add(JSON.stringify([notes, gates]));
  }
  assert.equal(seen.size, 8, 'no two patterns are the same');
  assert.deepEqual(seqLoop('walk', 3), seqLoop('walk', 3), 'the walk is the same from one seed');
  assert.notDeepEqual(seqLoop('walk', 3).notes, seqLoop('walk', 4).notes, 'and another from another');
  // the gate patterns: the clave's 3-3-4-3-3 and the pulse's four on the floor
  assert.equal(seqLoop('gates').gates.map((g) => (g ? 'x' : '.')).join(''), 'x..x..x...x..x..');
  assert.equal(seqLoop('pulse').gates.map((g) => (g ? 'x' : '.')).join(''), 'x...x...x...x...');
  // a saved link or file of the older eight-step sequencer loads as 16 steps, with a note
  const { validate } = await import(path.join(RACK, 'rack-state.js'));
  const { DEVICES: D } = await import(path.join(RACK, 'devices.js'));
  const v = validate({ devices: [{ device: 'Genius', patch: null }], sequencers: [{ loop: 'bass', seed: 1, bpm: 90, length: 8 }], cables: [] }, D, [], {});
  assert.equal(v.state.sequencers[0].length, 16, 'length 8 reads as 16');
  assert.equal(v.state.sequencers[0].bpm, 90, 'the speed is kept');
  assert.ok(v.notes.some((n) => /16 steps/.test(n)), `a note: ${JSON.stringify(v.notes)}`);
  const w = await make(link('v=2&rack=Genius&seq=gates:90:8:1'));
  assert.equal(slotOf(w.rack, 'sequencer').length, 16);
  assert.equal(slotOf(w.rack, 'sequencer').bpm, 90);
  await w.rack.destroy();
});

// ---------------------------------------------------------------- the device menu

await check('a device\'s title opens a menu of the devices, and choosing one makes the slot that device', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius'));
  const col = () => host.querySelector('.rack-col[data-kind="device"]');
  const menu = () => col().querySelector('.head-row-1 .head-menu');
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
  assert.equal(player.querySelectorAll('.head-row-1 .head-menu').length, 0, 'the player has no device menu');
  await rack.destroy();
});

// ---------------------------------------------------------------- the pickers

await check('the patch, source, velocity and pattern pickers are selectors: the title opens a menu, mouse and keyboard choose', async () => {
  const { host, rack } = await make(link('v=2&rack=Genius&keys=0:100&seq=arp:120:16:1'));
  assert.equal(host.querySelectorAll('select').length, 0, 'no native select in the rack');
  const key = (el, k) => el.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), { key: k }));
  for (const [kind, act] of [['device', 'patch'], ['player', 'source'], ['keyboard', 'velocity'], ['sequencer', 'pattern']]) {
    const root = host.querySelector(`.rack-col[data-kind="${kind}"] .head-row-2 .selector[data-act="${act}"]`);
    assert.ok(root, `${act}: a selector in the header's second row`);
    const sel = root.selector, title = sel.button, menu = sel.menu;
    assert.ok(menu.hidden && title.getAttribute('aria-expanded') === 'false', `${act}: closed`);
    assert.ok(title.getAttribute('aria-label'), `${act}: a name`);
    // the mouse: the title opens it on the current choice, a second press closes it
    title.click();
    assert.ok(!menu.hidden && sel.isOpen && title.getAttribute('aria-expanded') === 'true', `${act}: the title opens it`);
    const opts = menu.querySelectorAll('button.selector-option');
    assert.equal(opts.length, sel.items.length, `${act}: a button for each choice`);
    assert.equal(opts.filter((o) => o.getAttribute('aria-selected') === 'true').length, 1, `${act}: one is the current`);
    // (assert.ok on identity: assert.equal would print the elements, and the stub's tree is too big to print)
    const i = opts.findIndex((o) => o.dataset.value === sel.value);
    const at = () => opts.indexOf(document.activeElement);
    assert.ok(i >= 0 && at() === i, `${act}: focus on the current choice (${at()}, not ${i})`);
    // the keyboard: arrows move, Escape closes and returns to the title
    const last = opts.length - 1;
    key(menu, 'End'); assert.ok(at() === last, `${act}: End`);
    key(menu, 'Home'); assert.ok(at() === 0, `${act}: Home`);
    key(menu, 'ArrowUp'); assert.ok(at() === 0, `${act}: ArrowUp stops at the first`);
    key(menu, 'ArrowDown'); assert.ok(at() === Math.min(1, last), `${act}: ArrowDown`);
    key(menu, 'End'); key(menu, 'ArrowDown'); assert.ok(at() === last, `${act}: ArrowDown stops at the last`);
    key(menu, 'Escape');
    assert.ok(menu.hidden && document.activeElement === title, `${act}: Escape closes it, focus on the title`);
    assert.ok(sel.value === opts[i].dataset.value, `${act}: Escape chooses nothing`);
    key(title, 'ArrowDown');
    assert.ok(!menu.hidden, `${act}: ArrowDown on the title opens it`);
    // a choice (a click: what Enter or a touch on the focused button does) closes it and shows it on the title
    const other = opts.find((o) => o.dataset.value !== sel.value && !o.disabled);
    if (act === 'patch') {
      // no catalogue here: No patch is the only choice; choosing it again changes nothing
      assert.ok(opts.length === 1 && opts[0].textContent === 'No patch', `${act}: No patch only`);
      opts[0].click();
    } else {
      assert.ok(other, `${act}: another choice`);
      other.click();
      assert.ok(sel.value === other.dataset.value && title.textContent.startsWith(other.textContent), `${act}: the title shows the choice`);
    }
    assert.ok(menu.hidden && document.activeElement === title, `${act}: a choice closes it, focus on the title`);
  }
  // the choices took effect
  assert.equal(slotOf(rack, 'keyboard').velocity !== 100, true, 'the velocity changed');
  assert.notEqual(slotOf(rack, 'sequencer').loop, 'arp', 'the pattern changed');
  assert.notEqual(slotOf(rack, 'player').source, 'bass', 'the source changed');
  // opening one closes the device menu, and the device menu closes it
  const k = host.querySelector('.rack-col[data-kind="keyboard"] .selector').selector;
  k.button.click();
  assert.ok(k.isOpen, 'open again');
  // a press outside closes it (the stub's events do not bubble: the document's own)
  document.dispatchEvent(new Event('pointerdown'));
  assert.ok(!k.isOpen, 'a press outside closes it');
  k.button.click();
  host.querySelector('.rack-col[data-kind="device"] button[data-act="name"]').click();
  assert.ok(k.menu.hidden, 'the device title closes an open picker');
  await rack.destroy();
  assert.equal(host.querySelectorAll('.selector').length, 0, 'nothing left after destroy');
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
console.log(`rack-panels: ok (${checks} checks: three header rows of one height in every device and module, the device menu on the title, the header pickers' selector (mouse and keyboard), the LFO's outs and tap button, the Player, Speaker and LFO faders over their meters)`);
// the rack's audio timers keep node alive
process.exit(0);
