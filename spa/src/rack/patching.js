// owl-gen-patches web page (DEL6): what the patch page (app.js) and the rack (rack-component.js) share: a model
// as one route plays it, the controls' defaults, the jacks a device has for a model, the cables' drawing (the
// palette, the curve, the plugs, D118) and the tables' Value and State controls.
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
import { DEVICES, deviceOf, positionOf, format, keyOf } from "./devices.js";
import { idName, paramName } from "./names.js";

export const clamp = (v) => Math.min(1, Math.max(0, v));
/** A parameter whose spec leaves `init` out (undefined or null) starts at its build's own value: the rack takes it from
 * the worklet's `ready` at the first load (D207); until then, and on a page without a build, it is in the middle. */
export const fromBuild = (p) => p.init === undefined || p.init === null;
export const defaultOf = (p) => (fromBuild(p) ? 0.5 : clamp(positionOf(p, p.init)));

/** The model as one route plays it: each parameter with that route's own range and default (`routes` in the data).
 * The Gen route maps its 0..1 parameter over the gen~ export's range and starts at the export's value, which can
 * differ from the Faust port's. */
export function routeView(model, route) {
  return { ...model, parameters: model.parameters.map((p) => ({ ...p, ...((p.routes || {})[route] || {}) })) };
}

/** Every parameter's default position, {pid: 0..1}. */
export function defaults(model) {
  const v = {};
  for (const p of model.parameters) v[p.pid] = defaultOf(p);
  return v;
}

// the cables' colours, chosen in turn (D118): the Okabe-Ito palette without its black, readable for colour-blind
// users, each wire with a dark edge so that the light ones read on the light panels too
export const PALETTE = [["#E69F00", "orange"], ["#56B4E9", "sky blue"], ["#009E73", "green"], ["#F0E442", "yellow"],
  ["#0072B2", "blue"], ["#D55E00", "vermilion"], ["#CC79A7", "pink"]];

const SVGNS = "http://www.w3.org/2000/svg";
export function svgEl(name, attrs, parent) {
  const e = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

/** A jack's name in the table and the announcements: "CV out 1", "CV A in", "Port 6" (devices.js `short`). */
export function jackName(c) {
  if (c.short) return c.short;
  if (c.kind === "port") return `Port ${c.port}`;
  return (c.name || c.label || c.id).replace(/ \(.*\)$/, "");
}

/**
 * The jacks of `device` for `model`, by id: their control, signal, channel and direction (a Magus port's from the
 * model's outputs, as the worklet resolves it, D114). `devices`: the table to read (devices.js's by default).
 */
export function jackRoles(device, model, devices = DEVICES) {
  // the generic device's jacks are its patch's (G6c, D209)
  const d = deviceOf(device, model, devices), roles = {};
  const routed = new Set((model.outputs || []).map((o) => o.devices[device]));
  for (const c of d.controls) {
    if (!c.id || !c.signal) continue;
    const dir = c.dir === "io" && c.signal === "cv" ? ((c.outs || []).some((n) => routed.has(n)) ? "out" : "in") : c.dir;
    roles[c.id] = { c, id: c.id, signal: c.signal, dir, ch: c.signal === "audio" ? audioChannel(c) : undefined, name: jackName(c), g: null };
  }
  return roles;
}

/** An audio jack's channel, as the worklet reads it: its `ch` (0, 1 or "LR"), else from its id ("inL" 0, "outR" 1,
 * "in" a stereo jack, D133). */
export function audioChannel(c) {
  if (c.ch === 0 || c.ch === 1 || c.ch === "LR") return c.ch;
  return /L$/.test(c.id) ? 0 : /R$/.test(c.id) ? 1 : "LR";
}

/** What the worklet needs to resolve a build's jacks (the `cables` message's `builds` entry): the device's jacks and
 * volts (devices.js), the model's mapping on it, its parameters and its outputs' jacks. */
export function buildSpec(device, model) {
  const d = deviceOf(device, model);
  const keys = ["id", "signal", "dir", "via", "presses", "atten", "outs"];
  const jacks = d.controls.filter((c) => c.id && c.signal)
    .map((c) => Object.fromEntries(keys.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])));
  return { device, volts: d.volts, jacks, map: model.devices[device],
    params: model.parameters.map((p) => ({ name: p.name, pid: p.pid })),
    outputs: (model.outputs || []).map((o) => ({ pid: o.pid, button: o.button, at: o.devices[device] })) };
}

/** A cable's curve from (x0, y0) to (x1, y1): a cubic Bezier sagging with its length, kept above the panel's
 * bottom edge `h` (D118). */
export function cablePath(x0, y0, x1, y1, h) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const sag = Math.max(0, Math.min(3 + 0.35 * len, (h - 1.5 - Math.max(y0, y1)) / 0.75));
  const f = (v) => v.toFixed(2);
  return `M${f(x0)},${f(y0)} C${f(x0)},${f(y0 + sag)} ${f(x1)},${f(y1 + sag)} ${f(x1)},${f(y1)}`;
}

/** A plug on a jack: a ring for CV, a dot for a gate, a ring round a dot for audio, a square for MIDI (the kind not by
 * colour alone). */
export function plug(g, x, y, signal, col) {
  if (signal === "midi") {
    // a MIDI plug (D205): a square, as a USB plug's end
    svgEl("rect", { x: x - 2.1, y: y - 2.1, width: 4.2, height: 4.2, rx: 0.5, class: "plug-edge ring" }, g);
    svgEl("rect", { x: x - 2.1, y: y - 2.1, width: 4.2, height: 4.2, rx: 0.5, class: "plug-ring", stroke: col }, g);
  } else if (signal === "gate") {
    svgEl("circle", { cx: x, cy: y, r: 1.9, class: "plug-edge" }, g);
    svgEl("circle", { cx: x, cy: y, r: 1.5, class: "plug-dot", fill: col }, g);
  } else {
    svgEl("circle", { cx: x, cy: y, r: 2.35, class: "plug-edge ring" }, g);
    svgEl("circle", { cx: x, cy: y, r: 2.35, class: "plug-ring", stroke: col }, g);
    if (signal === "audio") svgEl("circle", { cx: x, cy: y, r: 0.9, class: "plug-dot", fill: col }, g);
  }
}

/** An arc over a control's 270 degrees, from its minimum to the position v (0..1). */
export function arcPath(x, y, R, v) {
  const a0 = -135 * Math.PI / 180, a1 = a0 + v * 270 * Math.PI / 180;
  const pt = (an) => [x + R * Math.sin(an), y - R * Math.cos(an)];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
  return `M${x0.toFixed(3)},${y0.toFixed(3)} A${R},${R} 0 ${v > 2 / 3 ? 1 : 0} 1 ${x1.toFixed(3)},${y1.toFixed(3)}`;
}

// what a press of each kind of button does (data: `buttons[].kind`, docs/decisions.md D88)
export const DOES = { trigger: "fires the patch", reset: "restarts the LFO's phase", stop: "ends the burst" };
// the OwlProgram button numbers: PUSHBUTTON 1, GREEN_BUTTON 2, RED_BUTTON 3, BUTTON_A..H 4..11
export const BITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/**
 * A button's State cell: a button held while pressed, by the pointer or Space / Enter, that presses the model's
 * button in the patch whether or not this device has it (issue 2470592c), by `press(ids, down)`. The first button
 * presses PUSHBUTTON with BUTTON_A, as the first button of every device does (web/devices.js), the others their own.
 */
export function holdButton(td, b, press) {
  const ids = b.button === 4 ? [1, 4] : [b.button];
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "hold";
  btn.setAttribute("aria-pressed", "false");
  btn.setAttribute("aria-label", `${b.name}: hold to press`);
  btn.title = `Hold to press ${b.name} (${idName(b.id)}): it ${DOES[b.kind] || "acts"}. Pointer, Space or Enter.`;
  let held = false;
  const down = (e) => { e.preventDefault(); btn.focus(); if (held) return; held = true; press(ids, true); };
  const up = () => { if (!held) return; held = false; press(ids, false); };
  btn.addEventListener("pointerdown", (e) => { try { btn.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } down(e); });
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointercancel", up);
  btn.addEventListener("lostpointercapture", up);
  btn.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") down(e); });
  btn.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); up(); } });
  btn.addEventListener("blur", up);
  btn.addEventListener("click", (e) => e.preventDefault());
  td.textContent = "";
  td.appendChild(btn);
}

/**
 * A Value cell: an up-down control as the panel's knobs are (issue 2470592c), for every parameter, mapped or not:
 * drag up and down, the mouse wheel or the arrow keys (shift: fine) move its position 0..1 (`get()`, `set(v)`), which
 * the parameter's range and taper map; double-click restores the default.
 */
export function valueControl(td, p, get, setParam) {
  td.classList.add("ctl");
  td.tabIndex = 0;
  td.setAttribute("role", "slider");
  td.setAttribute("aria-label", `${p.name} (${paramName(p.id)})`);
  td.setAttribute("aria-valuemin", "0");
  td.setAttribute("aria-valuemax", "1");
  td.title = `${p.name}: drag up and down, scroll or the arrow keys (shift: fine); double-click: default ${format(p, defaultOf(p))}`;
  const set = (v) => { const c = clamp(v); if (c !== get()) setParam(p, c); };
  let startY = 0, startV = 0, dragging = false;
  td.addEventListener("pointerdown", (e) => {
    dragging = true; startY = e.clientY; startV = get();
    try { td.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event has no pointer to capture */ }
    td.classList.add("drag"); td.focus(); e.preventDefault();
  });
  td.addEventListener("pointermove", (e) => { if (dragging) set(startV + (startY - e.clientY) / (e.shiftKey ? 600 : 150)); });
  const end = () => { dragging = false; td.classList.remove("drag"); };
  td.addEventListener("pointerup", end);
  td.addEventListener("pointercancel", end);
  td.addEventListener("wheel", (e) => { e.preventDefault(); set(get() - Math.sign(e.deltaY) * (e.shiftKey ? 0.002 : 0.01)); }, { passive: false });
  td.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.002 : 0.01;
    const to = { ArrowUp: get() + step, ArrowRight: get() + step, ArrowDown: get() - step, ArrowLeft: get() - step,
      PageUp: get() + 0.1, PageDown: get() - 0.1, Home: 0, End: 1 }[keyOf(e)];
    if (to === undefined) return;
    e.preventDefault();
    set(to);
  });
  td.addEventListener("dblclick", (e) => { e.preventDefault(); set(defaultOf(p)); });
}
