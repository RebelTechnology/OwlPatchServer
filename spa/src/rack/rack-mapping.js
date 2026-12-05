// owl-gen-patches web page (DEL6, G6): a patch's controls on each device when its spec has no mapping for that
// device (docs/rack-library.md sections 6 and 8, D195): the OWL firmware's own assignment, by OwlProgram id
// (docs/devices.md, the parameters, buttons and outputs table and each device's section). A library patch declares
// only its ids; this repository's models carry a mapping per device (docs/mappings.md, data/models.json), which is
// kept as it is.
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).

const LETTERS = "ABCDEFGH";

/** The generic device (G6c, D209): a virtual panel laid out from the patch itself (devices.js genericDevice), on
 * which every input parameter has its own knob and CV in, every button its own button and gate in, every output its
 * own CV or gate out: each control drives its own id, so it needs no mapping data. */
export const GENERIC = "Generic";
/** A parameter id without its prefix: "A", "AA" ("PARAMETER_AA"). */
export const bareId = (id) => String(id).replace(/^PARAMETER_/, "");
/** A button's key on the generic device, from its OwlProgram number (names.js): P the Pushbutton, G and R the green
 * and red buttons, A..H BUTTON_A..H; null for any other. */
export function buttonKey(b) {
  const n = typeof b === "number" ? b : Number.isInteger(b && b.button) ? b.button : null;
  if (n === 1) return "P";
  if (n === 2) return "G";
  if (n === 3) return "R";
  return n >= 4 && n <= 11 ? LETTERS[n - 4] : null;
}
/** The OwlProgram buttons a generic button (or its gate in) presses: its own, and Button A with the Pushbutton as every
 * OWL presses them together (docs/devices.md: the Genius's button 1, the Witch's 1, the Lich's 1). */
export const genericPresses = (n) => (n === 1 || n === 4 ? [1, 4] : [n]);
/** An output's jack on the generic device: "CV out F" (a parameter), "Gate out P" (a button); the jack's `outs`. */
export function genericOut(o) {
  if (o.button !== undefined && o.button !== null) { const k = buttonKey(o.button); return k ? `Gate out ${k}` : "none (no such button)"; }
  const id = bareId(o.id);
  return pidOf(id) !== null || /^[CD][A-H]$/.test(id) ? `CV out ${id}` : "none (no such parameter)";
}
/** A parameter id's pid as the firmware numbers them (PatchParameterId): A..H 0..7, AA..AH 8..15, BA..BH 16..23. */
export function pidOf(id) {
  const m = /^(?:PARAMETER_)?([A-H])$/.exec(id) || null;
  if (m) return LETTERS.indexOf(m[1]);
  const n = /^(?:PARAMETER_)?([AB])([A-H])$/.exec(id);
  return n ? (n[1] === "A" ? 8 : 16) + LETTERS.indexOf(n[2]) : null;
}

/** The control of input parameter `p` (`{id, pid}`) on `device`, as the firmware assigns it, in data/models.json's
 * shape; `order` the patch's input parameters in registration order (the Genius's CV ins take the first two). */
function paramControl(device, p, order) {
  if (device === GENERIC) {
    // its own knob, named by its id, with its own CV in (D209)
    const id = bareId(p.id);
    return { kind: "knob", knob: id, text: `Knob ${id} + CV in ${id}` };
  }
  const pid = pidOf(p.id) ?? p.pid, none = { kind: "none", text: `none (${p.init === undefined || p.init === null ? "the build's own value" : `default ${p.init}`}; not on the ${device})` };
  if (device === "Modular" || device === "Lich") {
    // A-D: the knob summed with its CV in (docs/devices.md: E on the Modular is uncertain, so not used)
    return pid >= 0 && pid <= 3 ? { kind: "knob", knob: LETTERS[pid], text: `Knob + CV ${LETTERS[pid]}` } : none;
  }
  if (device === "Witch") {
    if (pid >= 0 && pid <= 3) return { kind: "knob", knob: pid + 1, cv: pid + 1, text: `Knob ${pid + 1} + CV in ${pid + 1}` };
    return pid === 4 ? { kind: "knob", knob: 5, cv: null, text: "Knob 5" } : none;
  }
  if (device === "Genius") {
    // every input by encoder; encoder 1 starts on A, encoder 2 on B; CV A and B in add to the first two registered
    const encoder = pid === 0 ? 1 : pid === 1 ? 2 : null, n = order.indexOf(p), cv = n === 0 ? "A" : n === 1 ? "B" : null;
    const text = [encoder ? `Encoder ${encoder} (at load)` : "Encoder (select)", ...(cv ? [`CV ${cv} in`] : [])].join(", ");
    return { kind: "encoder", encoder, cv, text };
  }
  if (device === "Magus") {
    // ports 1-16 are A..H, AA..AH; 17-20 are BA..BD (encoder L); encoder n selects {2n-2, 2n-1, 2n+6, 2n+7} and
    // starts on 2n-2 (A, C, E, G)
    if (pid >= 0 && pid <= 15) {
      const port = pid + 1, encoder = Math.floor((pid % 8) / 2) + 1, atLoad = pid < 8 && pid % 2 === 0;
      return { kind: "port", port, encoder, at_load: atLoad, text: `Port ${port} (encoder ${encoder}${atLoad ? " at load" : ", select"})` };
    }
    if (pid >= 16 && pid <= 19) {
      const port = pid + 1, atLoad = pid === 16;
      return { kind: "port", port, encoder: "L", at_load: atLoad, text: `Port ${port} (encoder L${atLoad ? " at load" : ", select"})` };
    }
    return none;
  }
  return none;
}

// the button inputs by id: the control that presses it (docs/devices.md); none elsewhere
const BUTTONS_IN = {
  Modular: { PUSHBUTTON: "Pushbutton + push gate in", BUTTON_A: "Pushbutton + push gate in" },
  Lich: { PUSHBUTTON: "Button 1 + gate in 1", BUTTON_A: "Button 1 + gate in 1", BUTTON_B: "Button 2 + gate in 2" },
  Witch: { PUSHBUTTON: "Button 1 + trigger in 1", BUTTON_A: "Button 1 + trigger in 1", BUTTON_B: "Button 2 + trigger in 2",
    BUTTON_C: "Button 3 + trigger in 3", BUTTON_D: "Button 4 + trigger in 4" },
  Genius: { PUSHBUTTON: "Button A + trigger in A", BUTTON_A: "Button A + trigger in A", BUTTON_B: "Button B + trigger in B" },
  Magus: {},
};
// the outputs by id: a button's gate or LED, a parameter's CV out (the names of devices.js's `outs`)
const OUTS = {
  Modular: { PUSHBUTTON: "Push gate out + LED", BUTTON_A: "Push gate out + LED" },
  Lich: { PUSHBUTTON: "Gate out", BUTTON_A: "Button 1 LED", BUTTON_B: "Button 2 LED", BUTTON_C: "Gate out", PARAMETER_F: "CV out 1", PARAMETER_G: "CV out 2" },
  Witch: { PUSHBUTTON: "Gate out 1", BUTTON_A: "Button 1 LED", BUTTON_B: "Button 2 LED", BUTTON_C: "Button 3 LED", BUTTON_D: "Button 4 LED",
    BUTTON_E: "Gate out 1", BUTTON_F: "Gate out 2", PARAMETER_F: "CV out 1", PARAMETER_G: "CV out 2" },
  Genius: { PUSHBUTTON: "Trigger out A", BUTTON_A: "Trigger out A", BUTTON_B: "Trigger out B" },
  Magus: {},
};

/** An output's jack on `device` (`o`: `{id, pid?, button?}`; `n` its place among the patch's parameter outputs). */
function outJack(device, o, n) {
  if (device === GENERIC) return genericOut(o);
  const id = /^[A-H]$|^[AB][A-H]$/.test(o.id) ? `PARAMETER_${o.id}` : o.id;
  if (o.button === undefined && device === "Genius") return n === 0 ? "CV A out" : n === 1 ? "CV B out" : `none (the Genius has two CV outs)`;
  if (o.button === undefined && device === "Magus") {
    const pid = pidOf(id);
    return pid !== null && pid <= 19 ? `Port ${pid + 1} (output)` : "none (no such port)";
  }
  return (OUTS[device] || {})[id] || `none (not on the ${device})`;
}

/** The firmware's mapping of `spec` on `device` (D195): {params: {name: control}, buttons: [text], outputs: [text]}. */
export function firmwareMap(spec, device) {
  const order = spec.parameters || [];
  const params = {};
  for (const p of order) params[p.name] = paramControl(device, p, order);
  const buttons = (spec.buttons || []).map((b) => (device === GENERIC && buttonKey(b) ? `Button ${buttonKey(b)} + gate in ${buttonKey(b)}`
    : (BUTTONS_IN[device] || {})[b.id] || `none (no ${b.id} on the ${device})`));
  let n = 0;
  const outputs = (spec.outputs || []).map((o) => outJack(device, o, o.button === undefined ? n++ : -1));
  return { params, buttons, outputs };
}

/**
 * `spec` with a mapping on each of `devices`: the spec's own where it has one (data/models.json), else the
 * firmware's (firmwareMap). A new object; the spec is not changed.
 */
export function withMappings(spec, devices) {
  const out = { ...spec, devices: { ...(spec.devices || {}) },
    buttons: (spec.buttons || []).map((b) => ({ ...b, devices: { ...(b.devices || {}) } })),
    outputs: (spec.outputs || []).map((o) => ({ ...o, devices: { ...(o.devices || {}) } })) };
  for (const d of devices) {
    if (out.devices[d]) continue;
    const f = firmwareMap(spec, d);
    out.devices[d] = f.params;
    out.buttons.forEach((b, i) => { if (b.devices[d] === undefined) b.devices[d] = f.buttons[i]; });
    out.outputs.forEach((o, i) => { if (o.devices[d] === undefined) o.devices[d] = f.outputs[i]; });
  }
  return out;
}

/** The devices with the 128 x 64 OLED (docs/screen.md): the only ones a screen patch plays on (D201, D202). */
export const OLED_DEVICES = ["Genius", "Magus"];

/** Whether `device` may play `spec`: a screen patch (`spec.screen`, its own OLED drawing) on the OLED devices only,
 * every other patch anywhere (D202). */
export const offersOn = (spec, device) => !(spec && spec.screen) || OLED_DEVICES.includes(device);

/**
 * A patch's default device (D195, docs/rack-library.md section 8): the first of `order` on which every input
 * parameter has a control, else the one on which the most do; the Modular is never the default (the library has no
 * OWL1 build or memory figure per patch) unless it is the only device offered. A screen patch's is among the OLED
 * devices (D202). With the generic device in `order` (G6c, D209), a patch no panel fits gets it: the panels are tried
 * first, and the generic device, on which every patch fits, is the default only when none of them takes every input.
 */
export function defaultDevice(spec, order) {
  const m = withMappings(spec, order), ps = spec.parameters || [];
  const fit = (d) => ps.filter((p) => m.devices[d][p.name] && m.devices[d][p.name].kind !== "none").length;
  const oled = order.filter((d) => offersOn(spec, d));
  if (spec.screen && oled.length) order = oled;
  const generic = order.includes(GENERIC);
  const choices = order.filter((d) => d !== "Modular" && d !== GENERIC);
  if (!choices.length) return generic ? GENERIC : order[0] || null;
  const all = choices.find((d) => fit(d) === ps.length);
  if (all) return all;
  if (generic) return GENERIC;
  return choices.reduce((best, d) => (fit(d) > fit(best) ? d : best), choices[0]);
}
