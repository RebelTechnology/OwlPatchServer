#!/usr/bin/env node
// The Rack page in a real browser (owl-gen-patches docs/rack-library.md section 9): headless Chrome
// (Playwright's Chrome for Testing or any Chrome: CHROME=<path>) opens <site>/rack on a local stack
// (test/rack-browser.sh brings up the preview stack: the real compiler's builds of its six patches), and
//   - the page shows the rack (its bar, Play, the row of the player and the speaker) and the library's patches;
//   - the search finds MaxiSine and CppTest; Add puts each on its default device (the OWL Modular), the second
//     after the first in the row (player -> MaxiSine -> CppTest -> speaker, patched by the rack);
//   - the rack kept within the SPA: a knob set, the nav bar's Latest and Device (no page load), and
//     Rack again finds the same state, row and cables, its link back in the address;
//   - the second's device is changed to the Lich (the patch and its cables kept), and the Modular's note says
//     it is untested there;
//   - Play (a real click): the audio is finite and not silent; CppTest's Gain at 0 silences it (so both builds
//     play, in series), and back at its middle it sounds again;
//   - the start values: CppTest's Gain has no `init` in the catalogue's spec, and the rack's
//     value is its build's own, from the build's `ready`;
//   - the link (/rack#...) names both devices and patches, and opening it in a fresh page rebuilds the row;
//   - the MIDI keyboard: SineSynth (a SOUL synth, silent until a note) added after
//     CppTest (whose Gain at 0 silences what comes before it), a keyboard added and its MIDI out patched to
//     SineSynth's USB socket: silent, a key held sounds, let go it fades; the link has the keyboard and its cable;
//   - the sequencer: the keyboard's cable removed, a sequencer's MIDI out on
//     SineSynth's USB socket: silent with every step's gate off, sounding on the bass line (its MIDI events counted),
//     silent with the gates off again; the link has the sequencer and its cable;
//   - the generic device: last in the Add menu; CppTest moved to it (the sequencer,
//     keyboard and SineSynth removed first), its panel a knob and CV in per parameter of its library details, its
//     audio cables kept; its knob A (Gain) turned by real key events silences and restores the row, an LFO on its CV
//     in A moves Gain's effective value; the link has Generic:CppTest;
//   - the empty device: the rest removed, the Add menu's Genius with no search result
//     added adds it with no patch (not "No patch to play"); the player's sine through it: the master's two channels
//     the same samples, its meter peak the player's, its CPU 0; the link names the Genius alone;
//   - a slot changed in place: the empty Genius made a Lich from its device menu,
//     its cables kept; its patch menu's Search the library... and a result's Load on the Lich load MaxiSine on it
//     (sounding); its knob A set, CppTest from its patch menu keeps A; the link opens the same row in a fresh page;
//   - Add to rack: MaxiSine's patch page (its About tab) and its Add to rack opens /rack: the kept rack (the
//     Lich:CppTest above) with MaxiSine added after it on its default device, the Modular; then CppTest's, appended after
//     MaxiSine; the link has all three;
//   - a removed Player: CppTest on the new rack, Play, the Player removed while it plays: the speaker goes
//     silent; and with the Player removed before the audio starts, then Play: silent;
//   - no page error or exception.
// Node 22 or later, or Node 20 with --experimental-websocket (test/rack-browser.sh passes it); no npm
// packages: Chrome is driven over its DevTools protocol on 127.0.0.1, in a fresh profile removed at the end.
//
//   node test/rack-browser.mjs http://127.0.0.1:<port> [out-dir]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';

const site = process.argv[2];
const out = process.argv[3] || 'build/rack-browser';
if (!site || !/^http:\/\/127\.0\.0\.1:\d+$/.test(site)) { console.error('usage: rack-browser.mjs http://127.0.0.1:<port> [out-dir]'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOOK = fs.readFileSync(new URL('./preview/audio-hook.js', import.meta.url), 'utf8');

function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const pw = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(pw)) {
    for (const d of fs.readdirSync(pw).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
      const exe = path.join(pw, d, 'chrome-linux64/chrome');
      if (fs.existsSync(exe)) return exe;
    }
  }
  for (const n of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [n], { encoding: 'utf8' }).trim(); } catch (e) { /* next */ }
  }
  return null;
}

const exe = chromePath();
if (!exe) { console.error('rack-browser: no Chrome (set CHROME=<path>)'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rack-browser-'));
const chrome = spawn(exe, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--mute-audio', '--disable-audio-output', '--window-size=1400,1000', 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErr = '';
chrome.stderr.on('data', (d) => { chromeErr += d; });
const finish = (code) => {
  try { chrome.kill('SIGKILL'); } catch (e) { /* gone */ }
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* left */ }
  process.exit(code);
};
process.on('SIGINT', () => finish(130));
process.on('SIGTERM', () => finish(143));

let port = 0;
for (let i = 0; i < 300 && !port; i++) {
  const f = path.join(profile, 'DevToolsActivePort');
  if (fs.existsSync(f)) port = +fs.readFileSync(f, 'utf8').split('\n')[0];
  else await sleep(100);
}
if (!port) { console.error('rack-browser: Chrome did not start\n' + chromeErr.slice(-2000)); finish(2); }

const req = (method, p) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method }, (res) => {
    let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve(JSON.parse(body)));
  });
  r.on('error', reject); r.end();
});

/** A page target over CDP: send(method, params), on(event, fn), and its errors. */
async function openPage() {
  const t = await req('PUT', '/json/new?about:blank');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map(), handlers = new Map(), errors = [];
  ws.onmessage = (m) => {
    const x = JSON.parse(m.data);
    if (x.id && pending.has(x.id)) { const p = pending.get(x.id); pending.delete(x.id); if (x.error) p.reject(new Error(x.error.message)); else p.resolve(x.result); }
    else if (x.method) for (const fn of handlers.get(x.method) || []) fn(x.params);
  };
  const page = {
    errors,
    send: (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); }),
    on: (ev, fn) => { handlers.set(ev, [...(handlers.get(ev) || []), fn]); },
    close: () => ws.close(),
  };
  page.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails.exception ? p.exceptionDetails.exception.description : p.exceptionDetails.text}`));
  page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(`console.error: ${p.args.map((a) => a.value ?? a.description).join(' ')}`); });
  page.on('Log.entryAdded', (p) => { if (p.entry.level === 'error' && !/favicon/.test(p.entry.url || '')) errors.push(`log: ${p.entry.text} ${p.entry.url || ''}`); });
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Page.enable');
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  /** Evaluate an expression (awaited), its value. */
  page.eval = async (expr) => {
    const r = await page.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text}`);
    return r.result.value;
  };
  page.waitFor = async (expr, what, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      let v = null;
      try { v = await page.eval(expr); } catch (e) { /* not yet */ }
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
      await sleep(100);
    }
  };
  page.go = async (url) => { await page.send('Page.navigate', { url }); };
  /** A real click on the element `sel` (its centre), as a user's gesture. */
  page.click = async (sel) => {
    const r = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    if (!r) throw new Error(`no ${sel} to click`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  };
  page.type = async (sel, text) => {
    await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select(); })()`);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.send('Input.insertText', { text });
  };
  page.shot = async (file) => {
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(out, file), Buffer.from(r.data, 'base64'));
  };
  return page;
}

const steps = [];
const ok = (what) => { steps.push(what); console.log(`ok    ${what}`); };
/** The speaker's audio over `ms`: the hook's peak since a reset, and whether every sample was finite. */
const listen = async (page, ms = 1500) => {
  await page.eval('window.__previewAudio.peak = 0, window.__previewAudio.finite = true, 0');
  const b0 = await page.eval('window.__previewAudio.blocks');
  await sleep(ms);
  return page.eval(`({ peak: window.__previewAudio.peak, finite: window.__previewAudio.finite, blocks: window.__previewAudio.blocks - ${b0}, taps: window.__previewAudio.taps })`);
};
// The audio steps wait for a condition rather than sleep a fixed time first (under host load the worklet
// can take seconds to take a change): they listen in short windows until it holds, and fail after WAIT ms.
const WAIT = 10000, WINDOW = 200;
/**
 * Listens until the speaker is loud: some window's peak above `thr` (and `also()`, if given, truthy: say a MIDI
 * count). Its peak is the largest seen while waiting, and over `more` ms of listening after (a level for a later
 * step to compare with); `ms` how long the wait took. Not finite fails at once.
 */
const waitLoud = async (page, thr, fail, also = null, more = 0) => {
  const t0 = Date.now();
  let peak = 0, x = null;
  for (;;) {
    const r = await listen(page, WINDOW);
    if (!r.finite) throw new Error(fail({ peak: r.peak, finite: false, ms: Date.now() - t0, also: x }));
    peak = Math.max(peak, r.peak);
    x = also ? await also() : true;
    if (peak > thr && x) {
      const ms = Date.now() - t0;
      if (more) {
        const m = await listen(page, more);
        if (!m.finite) throw new Error(fail({ peak: m.peak, finite: false, ms: Date.now() - t0, also: x }));
        peak = Math.max(peak, m.peak);
      }
      return { peak, finite: true, ms, also: x };
    }
    if (Date.now() - t0 > WAIT) throw new Error(fail({ peak, finite: true, ms: Date.now() - t0, also: x }));
  }
};
/**
 * Listens until the speaker is quiet: every window's peak below `thr` for `hold` ms in a row (the windows the
 * hook polled at least 3 times in; a louder window starts the run again). Its peak is the run's largest; `ms` how
 * long the wait took, the run included. Not finite fails at once; no such run by WAIT ms (after `hold`) fails.
 */
const waitQuiet = async (page, thr, hold, fail) => {
  const t0 = Date.now();
  let run = 0, peak = 0, last = null;
  for (;;) {
    const w0 = Date.now();
    const r = await listen(page, WINDOW);
    if (!r.finite) throw new Error(fail({ peak: r.peak, finite: false, ms: Date.now() - t0 }));
    if (r.peak >= thr) { run = 0; peak = 0; last = r.peak; } else if (r.blocks >= 3) { run += Date.now() - w0; peak = Math.max(peak, r.peak); }
    if (run >= hold) return { peak, finite: true, ms: Date.now() - t0 };
    if (Date.now() - t0 > WAIT + hold) throw new Error(fail({ peak: last ?? peak, finite: true, ms: Date.now() - t0 }));
  }
};
/** Waits until a slot's build has loaded (its `ready`); the ms it took. */
const waitLoaded = async (page, slot, what) => {
  const t0 = Date.now();
  await page.waitFor(`(() => { const s = owlRack.internal.row.find((x) => x.slot === ${slot}); return !!(s && s.loaded); })()`, what, 20000);
  return Date.now() - t0;
};
/** Waits until the worklet's meter reports a build's parameter `pid` at `v` (the build has taken it); the ms it took. */
const waitValue = async (page, slot, pid, v, what) => {
  const t0 = Date.now();
  await page.waitFor(`(() => { const m = owlRack.internal.meter && owlRack.internal.meter.slots[${slot}]; return !!(m && m.values && Math.abs(m.values[${pid}] - ${v}) < 0.005); })()`, what, WAIT);
  return Date.now() - t0;
};
/** Waits until the page's link `h` passes `test` (it is written within 350 ms of a change); the link, else `fail(link)`. */
const waitLink = (page, test, fail) => page.waitFor(`(() => { const h = location.href; return (${test}) ? h : null; })()`, 'the link', WAIT)
  .catch(async () => { throw new Error(fail(await page.eval('location.href'))); });
// Once the rack has a device the page hides the search box; a device's patch menu entry Search the
// library... shows it again (with an Add beside each Load), so addPatch opens it that way and cancels after.
const addPatch = async (page, term, seo) => {
  const hidden = await page.eval("!document.querySelector('.rack-search input')");
  if (hidden) {
    const value = await page.eval(`(() => { const sel = owlRack.part("rack").querySelector('.rack-col [data-act="patch"]'); const o = sel && sel.options[sel.options.length - 1]; return o && o.textContent === 'Search the library…' ? o.value : null; })()`);
    if (value === null) throw new Error('the search box is hidden and no device has a Search the library… entry');
    await page.eval(`(() => { const sel = owlRack.part("rack").querySelector('.rack-col [data-act="patch"]'); sel.value = ${JSON.stringify(value)}; sel.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await page.waitFor("!!document.querySelector('.rack-search input')", 'the search box shown by the patch menu');
  }
  await page.type('.rack-search input', term);
  await page.waitFor(`!!document.querySelector('ul.rack-results li[data-seo-name="${seo}"] button')`, `${seo} in the search`);
  const before = await page.eval('owlRack.slots().filter((s) => s.patch === ' + JSON.stringify(seo) + ').length');
  await page.click(`ul.rack-results li[data-seo-name="${seo}"] button`);
  // the search box hides once the rack has a device, so the result's own note may be gone: the rack's
  // row and its note say what was added
  await page.waitFor(`owlRack.slots().filter((s) => s.patch === ${JSON.stringify(seo)}).length > ${before}`, `${seo} added`);
  const added = await page.eval('owlRack.part("rackNote").textContent');
  if (!/^Added the /.test(added)) throw new Error(`${seo}: the rack's note is ${added}`);
  if (await page.eval("!!document.querySelector('button[data-act=\"pick-cancel\"]')")) await page.click('button[data-act="pick-cancel"]');
  return added;
};

let code = 0, page = null;
try {
  page = await openPage();
  await page.go(`${site}/rack`);
  await page.waitFor('!!window.owlRack && !!document.querySelector(\'.rack-host [data-part="play"]\')', 'the rack');
  await page.waitFor('/patches in the library/.test((document.querySelector(\'.rack-search .note\') || {}).textContent || \'\') && !/^0 /.test(document.querySelector(\'.rack-search .note\').textContent)', 'the library list');
  const kinds = () => page.eval('owlRack.slots().map((s) => s.device || s.kind).join()');
  if ((await kinds()) !== 'player,speaker') throw new Error(`a new rack is ${await kinds()}, not the player and the speaker`);
  ok(`the page: the rack (player, speaker) and ${await page.eval("document.querySelector('.rack-search .note').textContent")}`);

  const a = await addPatch(page, 'maxisine', 'MaxiSine');
  const b = await addPatch(page, 'cpptest', 'CppTest');
  const row = await page.eval('JSON.stringify(owlRack.slots().map((s) => s.patch ? s.device + ":" + s.patch : s.kind))');
  if (row !== JSON.stringify(['player', 'Modular:MaxiSine', 'Modular:CppTest', 'speaker'])) throw new Error(`the row is ${row}`);
  // the instructions are collapsed until asked for; below the rack each patch has its section and a link to its page
  if (!(await page.eval('document.querySelector("#rack-intro").hidden'))) throw new Error('the instructions are open on load');
  await page.click('.rack-intro-toggle');
  if (await page.eval('document.querySelector("#rack-intro").hidden')) throw new Error('the instructions did not open');
  await page.click('.rack-intro-toggle');
  const secs = await page.eval('JSON.stringify([...document.querySelectorAll(".rack-patch")].map((e) => e.querySelector("h2 a").getAttribute("href")))');
  if (secs !== JSON.stringify(['/patch/MaxiSine', '/patch/CppTest'])) throw new Error(`the sections below the rack link to ${secs}`);
  await page.shot('rack-sections.png');
  const chain = await page.eval('JSON.stringify(owlRack.cables().map((c) => c.from.slot + "." + c.from.jack + ">" + c.to.slot + "." + c.to.jack))');
  ok(`search and Add: ${a}, ${b}; row ${row}; cables ${chain}`);

  // the rack kept within the SPA: a knob set, the page left by the nav bar's links (real clicks: the
  // router, no page load) for Latest and Device, and Rack again finds the same rack, its link back in the address
  await page.eval('owlRack.setParam(owlRack.slots().find((s) => s.patch === "MaxiSine").slot, 0, 0.25)');
  const kept = await page.eval('JSON.stringify(owlRack.state())');
  // the row and its cables, each slot named by its place in the row (a load numbers the slots afresh)
  const ROW = `(() => { const row = owlRack.slots(), at = (e) => ({ ...e, slot: row.findIndex((s) => s.slot === e.slot) });
    return JSON.stringify({ slots: row.map((s) => ({ ...s, slot: undefined })), cables: owlRack.cables().map((c) => ({ from: at(c.from), to: at(c.to), color: c.color })) }); })()`;
  const keptRow = await page.eval(ROW);
  await page.eval('window.__sameDocument = true');
  const nav = (href) => `#secondary-nav-bar-content a[href="${href}"]`;
  for (const [href, what] of [['/patches/latest', 'the Latest list'], ['/device', 'the Device page']]) {
    await page.click(nav(href));
    await page.waitFor(`location.pathname === ${JSON.stringify(href)} && !location.hash && !window.owlRack && !document.querySelector('.rack-host')`, what);
  }
  await page.click(nav('/rack'));
  await page.waitFor('window.owlRack && owlRack.slots().length === 4 && /MaxiSine/.test(location.hash)', 'the rack again');
  if (!(await page.eval('window.__sameDocument === true'))) throw new Error('the nav bar\'s links loaded a new page');
  const again = await page.eval('JSON.stringify(owlRack.state())');
  if (again !== kept) throw new Error(`the rack after Latest and Device: ${again}, not ${kept}`);
  const backRow = await page.eval(ROW);
  if (backRow !== keptRow) throw new Error(`the row and cables after Latest and Device: ${backRow}, not ${keptRow}`);
  ok(`the rack kept within the SPA: Latest, Device and Rack again (no page load) find the same row, cables and MaxiSine's knob (${JSON.parse(again).cables.length} cables)`);

  const cpp = await page.eval('owlRack.slots().find((s) => s.patch === "CppTest").slot');
  // the focus (the device the notes describe) is not in the link: the last device added had it, the rack opened
  // again gives it to its first; CppTest focused again, as a click on its name does
  await page.eval(`owlRack.internal.api.setFocus(${cpp})`);
  const ncab0 = await page.eval('owlRack.cables().length');
  await page.eval(`owlRack.setDevice(${cpp}, "Witch")`);
  await page.eval(`owlRack.setDevice(${cpp}, "Modular")`);
  const note = await page.eval('owlRack.part("deviceNote").textContent');
  if (!/Untested on the Modular/.test(note)) throw new Error(`the Modular's note: ${note}`);
  await page.eval(`owlRack.setDevice(${cpp}, "Lich")`);
  const row2 = await page.eval('JSON.stringify(owlRack.slots().map((s) => s.patch ? s.device + ":" + s.patch : s.kind))');
  if (row2 !== JSON.stringify(['player', 'Modular:MaxiSine', 'Lich:CppTest', 'speaker'])) throw new Error(`after the device change: ${row2}`);
  // a device change keeps the audio cables by channel: the Modular's and the Lich's In L/R and Out L/R are
  // channels 0 and 1, so CppTest stays patched with no re-patching
  const changeNote = await page.eval('owlRack.part("rackNote").textContent');
  if (!/is now the Lich/.test(changeNote) || /removed/.test(changeNote)) throw new Error(`the device change's notice: ${changeNote}`);
  const maxi = await page.eval('owlRack.slots().find((s) => s.patch === "MaxiSine").slot');
  const spk = await page.eval('owlRack.slots().find((s) => s.kind === "speaker").slot');
  const atCpp = await page.eval(`JSON.stringify(owlRack.cables().filter((c) => c.from.slot === ${cpp} || c.to.slot === ${cpp})
    .map((c) => [c.from, c.to].map((e) => e.slot + "." + e.jack + (e.ch === 0 || e.ch === 1 ? "/" + e.ch : "")).join(">")).sort())`);
  const want = JSON.stringify([`${cpp}.outL>${spk}.inL`, `${cpp}.outR>${spk}.inR`, `${maxi}.outL>${cpp}.inL`, `${maxi}.outR>${cpp}.inR`].sort());
  if (atCpp !== want) throw new Error(`CppTest's cables after the device change: ${atCpp}, not ${want}`);
  const ncab = await page.eval('owlRack.cables().length');
  if (ncab !== ncab0) throw new Error(`${ncab} cables after the device change, ${ncab0} before`);
  ok(`device per module: CppTest on the Modular (its note: untested), then the Lich; row ${row2}; its ${ncab} cables kept by channel (${changeNote})`);
  // The Witch (94 mm) and the Lich (128.5 mm) side by side have their tops on one line (MaxiSine on a Witch for it)
  await page.eval(`owlRack.setDevice(${maxi}, "Witch")`);
  const tops = JSON.parse(await page.eval('JSON.stringify([...document.querySelectorAll(".rack-host svg.rack-panel")].map((e) => ({ y: +e.getAttribute("y"), h: +e.getAttribute("height") })))'));
  if (new Set(tops.map((t) => t.h)).size < 2) throw new Error(`the panels are all one height: ${JSON.stringify(tops)}`);
  if (tops.some((t) => Math.abs(t.y - tops[0].y) > 1e-6)) throw new Error(`the panels' tops are not aligned: ${JSON.stringify(tops)}`);
  ok(`panels of different heights (${[...new Set(tops.map((t) => t.h))].join(', ')} mm) aligned at the top (y ${tops[0].y})`);
  await page.eval(`owlRack.setDevice(${maxi}, "Modular")`);
  await page.shot('rack-added.png');

  await page.click('.rack-host [data-part="play"]');
  await page.waitFor('window.__previewAudio && window.__previewAudio.taps > 0 && window.__previewAudio.blocks > 2', 'the audio to start');
  // the builds load in the worklet and fade in
  const tLoad = (await waitLoaded(page, maxi, 'MaxiSine to load')) + (await waitLoaded(page, cpp, 'CppTest to load'));
  const on = await waitLoud(page, 1e-3, (r) => `Play: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
  await page.eval(`owlRack.setParam(${cpp}, 0, 0)`);
  const tv0 = await waitValue(page, cpp, 0, 0, 'the meter to report CppTest\'s Gain at 0');
  const off = await waitQuiet(page, 1e-3, 1500, (r) => `CppTest's Gain at 0: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
  await page.eval(`owlRack.setParam(${cpp}, 0, 0.5)`);
  const tv1 = await waitValue(page, cpp, 0, 0.5, 'the meter to report CppTest\'s Gain at 0.5');
  const back = await waitLoud(page, 1e-3, (r) => `CppTest's Gain back at 0.5: peak ${r.peak} (${r.ms} ms)`);
  ok(`Play: finite, peak ${on.peak.toFixed(3)} (builds loaded +${tLoad} ms, sounding +${on.ms} ms); CppTest's Gain at 0: ${off.peak.toExponential(1)} (meter +${tv0} ms, quiet 1500 ms by +${off.ms} ms); back: ${back.peak.toFixed(3)} (meter +${tv1} ms, sounding +${back.ms} ms)`);
  // the start values: the spec leaves Gain's init out; the rack's value was the build's own (its ready's)
  const start = await page.eval(`(() => { const s = owlRack.internal.row.find((x) => x.slot === ${cpp}); return JSON.stringify({ init: s.spec.parameters[0].init ?? null, own: s.loaded && s.loaded.values ? s.loaded.values[0] : null, pending: s.pending.size }); })()`);
  const st0 = JSON.parse(start);
  if (st0.init !== null || !Number.isFinite(st0.own) || st0.pending !== 0) throw new Error(`CppTest's start value: ${start}`);
  ok(`start values: CppTest's Gain has no init in its spec; the build's own ${st0.own.toFixed(3)} taken from its ready`);
  await page.shot('rack-playing.png');

  const href = await waitLink(page, '/\\/rack#/.test(h) && /MaxiSine/.test(h) && /CppTest/.test(h) && /Lich/.test(h)', (h) => `the link: ${h}`);
  const p2 = await openPage();
  await p2.go(href);
  await p2.waitFor('window.owlRack && owlRack.slots().length === 4', 'the link\'s row');
  const row3 = await p2.eval('JSON.stringify(owlRack.slots().map((s) => s.patch ? s.device + ":" + s.patch : s.kind))');
  if (row3 !== row2) throw new Error(`the link opens ${row3}, not ${row2}`);
  ok(`the link ${href.replace(site, '')} opens the same row in a fresh page`);
  // the rack's page in front again: in the background Chrome runs the audio hook's 20 ms timer about once a second,
  // and a listen would read the speaker only that often
  await page.send('Page.bringToFront');
  await page.waitFor('document.visibilityState === "visible"', 'the rack\'s page in front');

  // the MIDI keyboard: CppTest's Gain at 0, so only SineSynth (after it) can sound
  await page.eval(`owlRack.setParam(${cpp}, 0, 0)`);
  const tk0 = await waitValue(page, cpp, 0, 0, 'the meter to report CppTest\'s Gain at 0');
  const ss = await addPatch(page, 'sinesynth', 'SineSynth');
  const synth = await page.eval('owlRack.slots().find((s) => s.patch === "SineSynth").slot');
  const kb = await page.eval('owlRack.addModule("keyboard")');
  const dev = await page.eval(`owlRack.slots().find((s) => s.slot === ${synth}).device`);
  // The Add patched the keyboard's MIDI out to the first free USB socket (the first device's: MaxiSine's);
  // that cable is taken off, to patch SineSynth's instead
  const autoCables = JSON.parse(await page.eval(`JSON.stringify(owlRack.cables().filter((c) => c.from.slot === ${kb}))`));
  if (autoCables.length !== 1 || autoCables[0].from.jack !== 'midi' || !/^usb/.test(autoCables[0].to.jack)) throw new Error(`the keyboard's Add cable: ${JSON.stringify(autoCables)}`);
  await page.eval(`owlRack.disconnect(${autoCables[0].uid})`);
  await page.eval(`owlRack.connect({ slot: ${kb}, jack: "midi" }, { slot: ${synth}, jack: "usbB" })`);
  const midiCable = await page.eval(`owlRack.cables().some((c) => c.from.slot === ${kb} && c.from.jack === "midi" && c.to.slot === ${synth} && c.to.jack === "usbB")`);
  if (!midiCable) throw new Error(`no MIDI cable from the keyboard to SineSynth: ${await page.eval('JSON.stringify(owlRack.cables())')}`);
  const tss = await waitLoaded(page, synth, 'SineSynth to load');
  const quiet = await waitQuiet(page, 1e-3, 1000, (r) => `before a key: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
  await page.eval(`owlRack.internal.api.key(${kb}, 0, true)`);
  let held;
  try { held = await waitLoud(page, 1e-3, (r) => `a key held: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`, null, 800); }
  finally { await page.eval(`owlRack.internal.api.key(${kb}, 0, false)`); }
  const after = await waitQuiet(page, held.peak / 10, 800, (r) => `the key let go: peak ${r.peak} (held ${held.peak}; ${r.ms} ms)`);
  const href2 = await waitLink(page, '/keys=/.test(h) && /k\\.midi/.test(h)', (h) => `the link has no keyboard or MIDI cable: ${h}`);
  ok(`MIDI keyboard: ${ss}; keyboard MIDI out to the ${dev}'s USB (SineSynth): before a key ${quiet.peak.toExponential(1)} (CppTest's Gain 0 on the meter +${tk0} ms, SineSynth loaded +${tss} ms, quiet 1000 ms by +${quiet.ms} ms), a key held ${held.peak.toFixed(3)} (sounding +${held.ms} ms), let go ${after.peak.toExponential(1)} (quiet 800 ms by +${after.ms} ms); the link ${href2.replace(site, '')}`);
  await page.shot('rack-keyboard.png');

  // the sequencer: the keyboard's cable off SineSynth, a sequencer's MIDI out on its USB
  // socket instead; with every step's gate off it is silent, on the bass line it plays, with the gates off again silent
  const kbCable = await page.eval(`owlRack.cables().find((c) => c.from.slot === ${kb} && c.to.slot === ${synth}).uid`);
  await page.eval(`owlRack.disconnect(${kbCable})`);
  const sq = await page.eval('owlRack.addModule("sequencer")');
  const gatesOff = `(() => { for (let i = 0; i < 16; i++) owlRack.internal.api.setStep(${sq}, i, { gate: false }); return 0; })()`;
  await page.eval(gatesOff);
  await page.eval(`owlRack.connect({ slot: ${sq}, jack: "midi" }, { slot: ${synth}, jack: "usbB" })`);
  const seqCable = await page.eval(`owlRack.cables().some((c) => c.from.slot === ${sq} && c.from.jack === "midi" && c.to.slot === ${synth} && c.to.jack === "usbB")`);
  if (!seqCable) throw new Error(`no MIDI cable from the sequencer to SineSynth: ${await page.eval('JSON.stringify(owlRack.cables())')}`);
  const seqQuiet = await waitQuiet(page, 1e-3, 1000, (r) => `the sequencer, every gate off: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
  await page.eval(`owlRack.internal.api.setLoop(${sq}, "bass")`);
  // the MIDI events SineSynth took (the meter's count, the keyboard's included), at least 10 with the sound
  const midiIn = async () => { const n = await page.eval(`(owlRack.internal.meter && owlRack.internal.meter.slots[${synth}] || {}).midi || 0`); return n >= 10 ? n : 0; };
  const seqOn = await waitLoud(page, 1e-3, (r) => `the sequencer's bass line: peak ${r.peak}, finite ${r.finite}, ${r.also || 'under 10'} MIDI events (${r.ms} ms)`, midiIn, 1500);
  const took = seqOn.also;
  await page.eval(gatesOff);
  const seqOff = await waitQuiet(page, seqOn.peak / 10, 800, (r) => `the sequencer's gates off again: peak ${r.peak} (playing ${seqOn.peak}; ${r.ms} ms)`);
  const href3 = await waitLink(page, '/seq=bass:/.test(h) && /q\\.midi-/.test(h)', (h) => `the link has no sequencer or its MIDI cable: ${h}`);
  ok(`sequencer: its MIDI out to the ${dev}'s USB (SineSynth): every gate off ${seqQuiet.peak.toExponential(1)} (quiet 1000 ms by +${seqQuiet.ms} ms), the bass line ${seqOn.peak.toFixed(3)} (${took} MIDI events, sounding +${seqOn.ms} ms), gates off again ${seqOff.peak.toExponential(1)} (quiet 800 ms by +${seqOff.ms} ms); the link ${href3.replace(site, '')}`);
  await page.shot('rack-sequencer.png');

  // the generic device: the Add menu offers it last; the sequencer, the keyboard and
  // SineSynth removed (the chain joined again, D143: MaxiSine -> CppTest -> speaker), CppTest moved to the generic
  // device, its panel laid out from the library's details (a knob and a CV in per parameter), its audio cables kept;
  // its knob A (Gain) turned by the keyboard (real key events) from 0: silent, then sounding; back to 0, an LFO on its
  // CV in A moves Gain's effective value and the row sounds; the link has Generic:CppTest
  await page.click('.rack-host [data-part="addDevice"]');
  const menu = await page.waitFor(`(() => { const m = owlRack.part("addMenu"); return m && !m.hidden ? JSON.stringify([...m.querySelectorAll("[data-act^=add-]")].map((b) => b.dataset.act)) : null; })()`, 'the Add menu');
  await page.click('.rack-host [data-part="addDevice"]');
  const acts = JSON.parse(menu).filter((x) => /^add-[A-Z]/.test(x));
  if (acts[acts.length - 1] !== 'add-Generic') throw new Error(`the Add menu's devices: ${acts}, Generic not last`);
  for (const s of [sq, kb, synth]) await page.eval(`owlRack.remove(${s})`);
  await page.eval(`owlRack.setDevice(${cpp}, "Generic")`);
  const row4 = await page.eval('JSON.stringify(owlRack.slots().map((s) => s.patch ? s.device + ":" + s.patch : s.kind))');
  if (row4 !== JSON.stringify(['player', 'Modular:MaxiSine', 'Generic:CppTest', 'speaker'])) throw new Error(`the generic row: ${row4}`);
  const gp = JSON.parse(await page.eval(`(() => { const s = owlRack.internal.row.find((x) => x.slot === ${cpp});
    return JSON.stringify({ params: s.model.parameters.map((p) => p.id), knobs: [...s.svg.querySelectorAll("g.knob")].map((g) => ((g.querySelector("title") || {}).textContent || "").split(":")[0]),
      jacks: Object.keys(s.roles), cables: owlRack.cables().filter((c) => c.from.slot === ${cpp} || c.to.slot === ${cpp}).map((c) => c.from.jack + ">" + c.to.jack).sort() }); })()`));
  if (!gp.params.length || gp.knobs.length !== gp.params.length || !gp.params.every((id) => gp.knobs.includes(`Knob ${id}`) && gp.jacks.includes(`cv${id}i`)))
    throw new Error(`the generic CppTest's panel: ${JSON.stringify(gp)}`);
  if (JSON.stringify(gp.cables) !== JSON.stringify(['outL>inL', 'outL>inL', 'outR>inR', 'outR>inR'])) throw new Error(`the generic CppTest's cables: ${gp.cables}`);
  const knobSel = `(() => { const s = owlRack.internal.row.find((x) => x.slot === ${cpp}); return [...s.svg.querySelectorAll("g.knob")].find((g) => /^Knob A:/.test((g.querySelector("title") || {}).textContent || "")); })()`;
  const keys = async (key, code, n) => {
    await page.eval(`${knobSel}.focus(), 0`);
    for (let i = 0; i < n; i++) for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: key === 'ArrowUp' ? 38 : 40 });
  };
  const gainOf = () => page.eval(`owlRack.internal.row.find((x) => x.slot === ${cpp}).values[0]`);
  // the generic device loads CppTest's build again: its knob turns once it has, and the meter reports each value
  const tgen = await waitLoaded(page, cpp, 'CppTest to load on the generic device');
  const knobFail = (g0, q, g1, on) => `the generic CppTest's knob A by the keyboard: Gain ${g0} ${q}, then ${g1} ${on}`;
  await keys('ArrowDown', 'ArrowDown', 100);
  const g0 = await gainOf();
  if (g0 !== 0) throw new Error(knobFail(g0, '-', '-', '-'));
  const tg0 = await waitValue(page, cpp, 0, 0, 'the meter to report the generic CppTest\'s Gain at 0');
  const genQuiet = await waitQuiet(page, 1e-3, 800, (r) => knobFail(g0, `${r.peak} (finite ${r.finite}, ${r.ms} ms)`, '-', '-'));
  await keys('ArrowUp', 'ArrowUp', 50);
  const g1 = await gainOf();
  if (!(g1 > 0.2)) throw new Error(knobFail(g0, genQuiet.peak, g1, '-'));
  const tg1 = await waitValue(page, cpp, 0, g1, `the meter to report the generic CppTest's Gain at ${g1}`);
  const genOn = await waitLoud(page, 1e-3, (r) => knobFail(g0, genQuiet.peak, g1, `${r.peak} (finite ${r.finite}, ${r.ms} ms)`));
  await keys('ArrowDown', 'ArrowDown', 100);
  const lfo = await page.eval('owlRack.addModule("lfo")');
  await page.eval(`owlRack.connect({ slot: ${lfo}, jack: "sine" }, { slot: ${cpp}, jack: "cvAi" })`);
  // Gain's effective value on the meter, read until it has taken 4 values (or WAIT ms)
  const effs = new Set(), te0 = Date.now();
  while (effs.size < 4 && Date.now() - te0 < WAIT) {
    const e = await page.eval(`(() => { const m = owlRack.internal.meter && owlRack.internal.meter.slots[${cpp}]; return m && m.effective ? m.effective[0] : null; })()`);
    if (Number.isFinite(e)) effs.add(e.toFixed(3));
    await sleep(40);
  }
  const te = Date.now() - te0;
  const cvFail = (r) => `an LFO on the generic CppTest's CV in A: Gain took ${effs.size} values, peak ${r.peak} (finite ${r.finite}, ${r.ms} ms)`;
  if (effs.size < 4) throw new Error(cvFail({ peak: '-', finite: '-', ms: te }));
  const genCv = await waitLoud(page, 1e-3, cvFail);
  const href4 = await waitLink(page, '/Generic:CppTest/.test(h)', (h) => `the link has no Generic:CppTest: ${h}`);
  ok(`generic device: last in the Add menu (${acts.join(' ')}); CppTest on it (loaded +${tgen} ms), ${gp.knobs.length} knob(s) and CV in(s) from its details, its 4 audio cables kept; knob A by the keyboard: Gain 0 ${genQuiet.peak.toExponential(1)} (meter +${tg0} ms, quiet 800 ms by +${genQuiet.ms} ms), Gain ${g1.toFixed(2)} ${genOn.peak.toFixed(3)} (meter +${tg1} ms, sounding +${genOn.ms} ms); an LFO on CV in A: Gain took ${effs.size} values (+${te} ms), peak ${genCv.peak.toFixed(3)} (sounding +${genCv.ms} ms); the link ${href4.replace(site, '')}`);
  await page.shot('rack-generic.png');

  // the empty device: every device and module but the player and the speaker
  // removed, the Add menu's Genius (a real click, no search result added) adds it with no patch, not "No patch to
  // play"; the player's sine through it into the speaker's left in and straight into its right: the master's two
  // channels the same samples, its meter peak the player's, its CPU 0, the speaker sounding; the link names the
  // Genius alone
  for (const s of JSON.parse(await page.eval('JSON.stringify(owlRack.slots().filter((s) => s.kind !== "player" && s.kind !== "speaker").map((s) => s.slot))'))) {
    await page.eval(`owlRack.remove(${s})`);
  }
  await page.click('.rack-host [data-part="addDevice"]');
  await page.waitFor('!owlRack.part("addMenu").hidden', 'the Add menu');
  await page.click('.rack-host [data-part="addMenu"] [data-act="add-Genius"]');
  const empty = await page.waitFor('(() => { const s = owlRack.slots().find((x) => x.device === "Genius"); return s ? JSON.stringify(s) : null; })()', 'the empty Genius');
  const eg = JSON.parse(empty), addNote = await page.eval('owlRack.part("rackNote").textContent');
  if (eg.patch !== null || eg.ref !== null || /No patch to play/.test(addNote) || !/with no patch/.test(addNote)) throw new Error(`Add Genius with no patch: ${empty}, ${addNote}`);
  const menuShows = await page.eval(`(() => { const s = owlRack.part("rack").querySelector('.rack-col[data-slot="${eg.slot}"] [data-act="patch"]'); return s ? s.value + "|" + s.options[0].textContent : null; })()`);
  if (menuShows !== '|No patch') throw new Error(`the empty Genius's patch menu: ${menuShows}`);
  const pl = await page.eval('owlRack.slots().find((s) => s.kind === "player").slot');
  await page.eval(`(() => { const sel = owlRack.part("rack").querySelector('.rack-col[data-slot="${pl}"] [data-act="source"]'); sel.value = "sine"; sel.onchange(); return 0; })()`);
  await page.eval(`(owlRack.internal.api.setCables([{ from: { build: ${pl}, jack: "outL" }, to: { build: ${eg.slot}, jack: "inL" } }, { from: { build: ${pl}, jack: "outR" }, to: { build: ${eg.slot}, jack: "inR" } },
    { from: { build: ${eg.slot}, jack: "outL" }, to: { build: ${spk}, jack: "inL" } }, { from: { build: ${pl}, jack: "outR" }, to: { build: ${spk}, jack: "inR" } }]), 0)`);
  await waitLoaded(page, eg.slot, 'the empty Genius to load');
  const thru = await waitLoud(page, 1e-2, (r) => `through the empty Genius: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`, null, 800);
  const lr = JSON.parse(await page.eval(`(async () => { const R = owlRack.internal, sp = R.ctx.createChannelSplitter(2); R.node.connect(sp);
    const an = [0, 1].map((i) => { const a = R.ctx.createAnalyser(); a.fftSize = 2048; sp.connect(a, i); return a; });
    let best = Infinity, top = 0;
    for (let i = 0; i < 20 && best > 1e-6; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const [l, r] = an.map((a) => { const b = new Float32Array(2048); a.getFloatTimeDomainData(b); return b; });
      let d = 0; for (let k = 0; k < l.length; k++) { d = Math.max(d, Math.abs(l[k] - r[k])); top = Math.max(top, Math.abs(l[k])); }
      best = Math.min(best, d);
    }
    const m = R.meter.slots;
    return JSON.stringify({ diff: best, top, peaks: [m[${eg.slot}].peak[0], m[${pl}].peak[0]], cpu: m[${eg.slot}].cpu }); })()`));
  if (!(lr.diff <= 1e-6 && lr.top > 0.05) || Math.abs(lr.peaks[0] - lr.peaks[1]) > 1e-6 || !(lr.peaks[0] > 0.4) || lr.cpu !== 0) throw new Error(`the empty Genius's pass-through: ${JSON.stringify(lr)}`);
  const href5 = await waitLink(page, '/rack=Genius(&|$)/.test(h)', (h) => `the link has no empty Genius: ${h}`);
  ok(`empty device: the Add menu's Genius with no patch (${addNote}); the player's sine through it: the master's L - R ${lr.diff.toExponential(1)} (peak ${lr.top.toFixed(3)}), its meter peak the player's (${lr.peaks[0].toFixed(3)}), CPU ${lr.cpu}, the speaker ${thru.peak.toFixed(3)}; the link ${href5.replace(site, '')}`);
  await page.shot('rack-empty.png');

  // a slot's device and patch changed in place: the empty Genius made a Lich from its
  // device menu (its cables kept); its patch menu's Search the library... puts the search in its mode, and a result's
  // Load on the Lich (a real click) loads MaxiSine on it, in place, its cables kept, sounding; MaxiSine's knob A set,
  // its patch menu (which lists the patches the rack has described) sets CppTest, A's value kept; the link has
  // Lich:CppTest and opens the same row in a fresh page
  const col = (what) => `owlRack.part("rack").querySelector('.rack-col[data-slot="${eg.slot}"] [data-act="${what}"]')`;
  const choose = (what, v) => page.eval(`(() => { const sel = ${col(what)}; sel.value = ${JSON.stringify(v)}; sel.dispatchEvent(new Event("change", { bubbles: true })); return sel.value; })()`);
  const ncab5 = await page.eval('owlRack.cables().length');
  await page.eval(`owlRack.setDevice(${eg.slot}, "Lich")`); // the device menu is a popup on the name button; the API is what it calls
  const devNote = await page.eval('owlRack.part("rackNote").textContent');
  const slotNow = () => page.eval(`JSON.stringify(owlRack.slots().filter((s) => s.kind === "device").map((s) => [s.slot, s.device, s.patch]))`);
  if ((await slotNow()) !== JSON.stringify([[eg.slot, 'Lich', null]]) || (await page.eval('owlRack.cables().length')) !== ncab5 || !/is now the Lich; kept 3 cables/.test(devNote)) {
    throw new Error(`the device menu: ${await slotNow()}, ${await page.eval('owlRack.cables().length')} cables of ${ncab5} (${devNote})`);
  }
  const pick = await page.eval(`(() => { const sel = ${col('patch')}, o = sel.options[sel.options.length - 1]; return o.textContent + "|" + o.value; })()`);
  if (pick.split('|')[0] !== 'Search the library…') throw new Error(`the patch menu's last entry: ${pick}`);
  await choose('patch', pick.split('|')[1]);
  await page.waitFor(`!!document.querySelector('.rack-pick[data-pick-slot="${eg.slot}"]')`, 'the search to choose for the Lich');
  await page.type('.rack-search input', 'maxisine');
  await page.waitFor('!!document.querySelector(\'ul.rack-results li[data-seo-name="MaxiSine"] button[data-act="load"]\')', 'MaxiSine\'s Load on the Lich');
  await page.click('ul.rack-results li[data-seo-name="MaxiSine"] button[data-act="load"]');
  // the search box hides again once the load is done (the target is cleared): the rack's status says it
  const loadedOn = await page.waitFor('(() => { const t = owlRack.part("status").textContent; return /^the Lich: MaxiSine loaded/.test(t) ? t : null; })()', 'MaxiSine loaded on the Lich');
  if ((await slotNow()) !== JSON.stringify([[eg.slot, 'Lich', 'MaxiSine']])) throw new Error(`Load on the Lich: the row's device ${await slotNow()}`);
  if ((await page.eval('owlRack.cables().length')) !== ncab5) throw new Error('Load on the Lich: a cable dropped');
  if (await page.eval('!!document.querySelector(".rack-pick")')) throw new Error('the search still chooses for the Lich after the load');
  await page.waitFor(`(() => { const s = owlRack.internal.row.find((x) => x.slot === ${eg.slot}); return s && s.loaded && s.loaded.name === "MaxiSine" ? 1 : 0; })()`, 'MaxiSine\'s build on the Lich');
  const maxiOn = await waitLoud(page, 1e-3, (r) => `MaxiSine on the Lich: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
  await page.eval(`owlRack.setParam(${eg.slot}, 0, 0.25)`);
  await choose('patch', 'CppTest');
  await page.waitFor(`(() => { const s = owlRack.internal.row.find((x) => x.slot === ${eg.slot}); return s && s.loaded && s.loaded.name === "CppTest" ? 1 : 0; })()`, 'CppTest\'s build on the Lich', WAIT);
  const patchNote = await page.eval('owlRack.part("rackNote").textContent');
  const d6 = JSON.parse(await page.eval('JSON.stringify(owlRack.state().devices)'));
  if (d6.length !== 1 || d6[0].device !== 'Lich' || d6[0].patch !== 'CppTest' || d6[0].vals.A !== 0.25 || !/Kept the value of A .*from MaxiSine/.test(patchNote)) {
    throw new Error(`the patch menu's CppTest: ${JSON.stringify(d6)} (${patchNote})`);
  }
  if ((await page.eval('owlRack.cables().length')) !== ncab5) throw new Error('the patch menu\'s CppTest: a cable dropped');
  const href6 = await waitLink(page, '/(rack=Lich:CppTest|device=Lich&patch=CppTest)(&|$)/.test(h) && /A:0\\.25/.test(h)', (h) => `the link has no Lich:CppTest with A 0.25: ${h}`);
  // the row and cables as ROW gives them, the refs left out (a fresh page may name a patch before the store's list)
  const ROW6 = ROW.replace('...s, slot: undefined', '...s, slot: undefined, ref: undefined');
  const kept6 = await page.eval(ROW6);
  const p3 = await openPage();
  await p3.go(href6);
  await p3.waitFor('window.owlRack && owlRack.slots().some((s) => s.patch === "CppTest")', 'the changed link\'s row');
  const row6 = await p3.eval(ROW6), st6 = JSON.parse(await p3.eval('JSON.stringify(owlRack.state().devices)'));
  if (row6 !== kept6 || st6[0].vals.A !== 0.25) throw new Error(`the changed link opens ${row6} ${JSON.stringify(st6)}, not ${kept6}`);
  const menus6 = await p3.eval('(() => { const c = owlRack.part("rack").querySelector(".rack-col[data-kind=\\"device\\"]"); return c.querySelector(".head-name").textContent + ":" + c.querySelector("[data-act=patch] option:checked").textContent; })()');
  if (menus6 !== 'Lich:CppTest') throw new Error(`the changed link's menus show ${menus6}`);
  ok(`slot change in place: the empty Genius made a Lich from its device menu (${devNote}); Search the library… then ${loadedOn} (sounding ${maxiOn.peak.toFixed(3)}), its ${ncab5} cables kept; MaxiSine's A at 0.25, then CppTest from its patch menu (${patchNote}); the link ${href6.replace(site, '')} opens the same row, its menus ${menus6}`);
  await page.shot('rack-slot-changed.png');

  // Add to rack on a patch page's About tab: the rack above kept in the tab (its Lich:CppTest); MaxiSine's
  // page opened (a page load), its Add to rack (a real click) opens /rack: the kept rack with MaxiSine added after its
  // devices, on its default device (the Modular), as the search's Add puts it, and the page says so; then CppTest's, with
  // the rack holding MaxiSine: appended after it; the link has all three
  const SLOTS = 'JSON.stringify(owlRack.slots().map((s) => s.device ? s.device + ":" + (s.patch || "") : s.kind))';
  const addSteps = [];
  let rowNow = await page.eval(SLOTS);
  if (rowNow !== JSON.stringify(['player', 'Lich:CppTest', 'speaker'])) throw new Error(`Add to rack: the rack before is ${rowNow}`);
  for (const seo of ['MaxiSine', 'CppTest']) {
    await page.go(`${site}/patch/${seo}#About`);
    await page.waitFor('(() => { const b = document.querySelector("button.add-to-rack-button"); return !!(b && !b.disabled); })()', `${seo}'s Add to rack`);
    if (seo === 'MaxiSine') await page.shot('patch-add-to-rack.png');
    await page.click('button.add-to-rack-button');
    await page.waitFor('location.pathname === "/rack" && !!window.owlRack', `the rack after ${seo}'s Add to rack`);
    const note = await page.waitFor('(() => { const n = document.querySelector(".rack-add-note"); return n && /Added on the /.test(n.textContent) ? n.textContent : null; })()', `${seo} added from its page`);
    const row = await page.eval(SLOTS);
    const want = JSON.stringify([...JSON.parse(rowNow).filter((k) => k !== 'speaker'), `Modular:${seo}`, 'speaker']);
    if (row !== want) throw new Error(`${seo}'s Add to rack: the rack was ${rowNow}, is ${row}, not ${want}`);
    addSteps.push(`${seo}: ${rowNow} -> ${row} (${note})`);
    rowNow = row;
  }
  const href7 = await waitLink(page, '/Lich:CppTest/.test(h) && /Modular:MaxiSine/.test(h) && /Modular:CppTest/.test(h)', (h) => `the link after Add to rack has not the three devices: ${h}`);
  ok(`Add to rack from the patch pages' About tab: ${addSteps.join('; ')}; the link ${href7.replace(site, '')}`);
  await page.shot('rack-add-to-rack.png');
  // a removed Player is silent: a new rack (player, speaker) with CppTest (it only processes its input, so
  // nothing but the Player's sound can be heard), played; the Player removed while it plays, the speaker goes quiet;
  // and again with the Player removed before the audio starts, then Play
  const p4 = await openPage();
  const removeSteps = [];
  for (const when of ['while playing', 'before the audio starts']) {
    await p4.go('about:blank');
    await p4.go(`${site}/rack#v=2&rack=Witch:CppTest&players=sine:0&cables=p.outL-0.in/L.0,p.outR-0.in/R.1,0.out/L-s.inL.2,0.out/R-s.inR.3`);
    await p4.waitFor('!!window.owlRack && !!document.querySelector(\'.rack-host [data-part="play"]\')', 'the rack from its link');
    await p4.waitFor('owlRack.slots().map((s) => s.device || s.kind).join() === "player,Witch,speaker" && owlRack.cables().length === 4', 'the player, CppTest and the speaker, patched');
    const dev = await p4.eval('owlRack.slots().find((s) => s.patch === "CppTest").slot');
    const playNow = async () => {
      await p4.click('.rack-host [data-part="play"]');
      await p4.waitFor('window.__previewAudio && window.__previewAudio.taps > 0 && window.__previewAudio.blocks > 2', 'the audio to start');
      await waitLoaded(p4, dev, 'CppTest to load');
    };
    let loud = null;
    if (when === 'while playing') {
      await playNow();
      loud = await waitLoud(p4, 1e-3, (r) => `the Player's sound before it is removed: peak ${r.peak}, finite ${r.finite} (${r.ms} ms)`);
    }
    await p4.click('.rack-host button[aria-label="Remove Player"]');
    await p4.waitFor('!owlRack.slots().some((s) => s.kind === "player")', 'the Player removed');
    if (when !== 'while playing') await playNow();
    const quiet = await waitQuiet(p4, 1e-4, 1500, (r) => `the Player removed ${when}: the speaker's peak ${r.peak} (finite ${r.finite}, ${r.ms} ms)`);
    const left = await p4.eval('owlRack.slots().map((s) => s.device || s.kind).join()');
    if (left !== 'Witch,speaker') throw new Error(`the Player removed ${when}: the row is ${left}`);
    removeSteps.push(`${when}${loud ? ` (peak ${loud.peak.toFixed(3)} before)` : ''}: silent ${quiet.peak.toExponential(1)} for 1500 ms by +${quiet.ms} ms`);
  }
  ok(`a removed Player is silent at the speaker: ${removeSteps.join('; ')}`);
  const errs = [...page.errors, ...p2.errors, ...p3.errors, ...p4.errors];
  if (errs.length) throw new Error(`page errors: ${errs.join('; ')}`);
  ok('no page error or exception');
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ site, chrome: exe, steps, date: new Date().toISOString() }, null, 1) + '\n');
  console.log(`rack browser ok: ${steps.length} steps (${out}/results.json, rack-added.png, rack-playing.png, rack-keyboard.png, rack-sequencer.png, rack-generic.png, rack-empty.png, rack-slot-changed.png, patch-add-to-rack.png, rack-add-to-rack.png)`);
} catch (err) {
  console.log(`FAIL  ${err.message}`);
  if (page) {
    // what the page showed: a screenshot, the search, the rack's status and notice, the page's errors
    try {
      await page.shot('fail.png');
      console.log('      search: ' + await page.eval("JSON.stringify([(document.querySelector('.rack-search input') || {}).value, [...document.querySelectorAll('ul.rack-results li')].map((li) => li.textContent)])"));
      console.log('      rack: ' + await page.eval("JSON.stringify([owlRack.part('status').textContent, owlRack.part('rackNote').textContent])"));
    } catch (e) { /* the page is gone */ }
    if (page.errors.length) console.log('      errors: ' + page.errors.join('; '));
  }
  code = 1;
}
finish(code);
