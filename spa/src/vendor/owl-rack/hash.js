// owl-gen-patches web page (DEL6): the link in the URL hash, its syntax (graphical patching, phase 1;
// docs/patching.md section 3, Saving in the URL hash; docs/decisions.md D107, D122-D125).
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
//   #v=2&device=Lich&patch=offset-spline-random&route=gen&cables=cv1o-cvAi.2,go-g1i.0&vals=A:0.42,cvAi:0.5
//
// - v: the version; a hash without it is version 1 (device, patch and route only: the page's links before cables);
// - device, patch: the device and the model; route: only when it is not the model's chosen one;
// - cables: output jack - input jack . colour, comma-separated, by the jacks' stable ids (web/devices.js) and an
//   index into the page's palette;
// - vals: the controls' positions, 0..1, those that differ from the default: a parameter by its OwlProgram id
//   ("A", "AA"), an attenuator by its jack's id ("cvAi").
//
// Only the syntax is here, so that node can test it (scripts/test-hash.mjs): what the ids mean (a device, a model,
// a jack, a parameter) is checked by the page (app.js), which drops what it cannot use with a notice. Several
// devices (the rack page, rack.html) add `rack=Genius:ufo,Lich:offset-spline-random:gen` in place of device and
// patch, with each cable end and value prefixed by its device's number (`1.cv1o-0.cvAi.3`, `vals=0.A:0.42`): that
// form is web/rack-state.js's, built on the readers here; the patch page refuses it with a notice.

export const VERSION = 2;
/** A jack's or a control's id (web/devices.js, the models' OwlProgram ids): letters, digits, "_". */
export const ID = "[A-Za-z0-9_]+";
const CABLE = new RegExp(`^(${ID})-(${ID})(?:\\.([0-9]+))?$`);
/** A device's, a model's or a route's name. */
export const NAME = /^[A-Za-z0-9_.-]+$/;

/** A control's position for the link: at most three decimals, no trailing zeros ("0.42", "1", "0"). */
export function formatValue(v) {
  const r = Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  return r === 0 ? "0" : String(r);
}

/**
 * The hash (without "#") of {device, patch, route?, cables: [{from, to, color}], vals: [[key, value]]}, in this
 * order of keys; empty cables and vals are left out.
 */
export function formatHash({ device, patch, route = null, cables = [], vals = [] }) {
  const parts = [`v=${VERSION}`, `device=${encodeURIComponent(device)}`, `patch=${encodeURIComponent(patch)}`];
  if (route) parts.push(`route=${encodeURIComponent(route)}`);
  if (cables.length) parts.push(`cables=${cables.map((k) => `${k.from}-${k.to}.${k.color}`).join(",")}`);
  if (vals.length) parts.push(`vals=${vals.map(([k, v]) => `${k}:${formatValue(v)}`).join(",")}`);
  return parts.join("&");
}

/**
 * The hash's parts: {version, device, patch, route, cables: [{from, to, color}], vals: [[key, value]], notes}.
 * Absent parts are null (cables and vals: empty); what cannot be read is left out, with a note (a short
 * sentence) in `notes`, never an exception. `colors`: the palette's length (a colour outside it is null, noted).
 */
/**
 * The hash's fields, by name, in their order: decoded, the first of a name given twice kept. `notes` gets a short
 * sentence for each part left out. Shared with the rack page's form (web/rack-state.js).
 */
export function readFields(text, notes = []) {
  const fields = new Map();
  const body = String(text || "").replace(/^#/, "");
  const dec = (s) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch (e) { return null; } };
  for (const part of body ? body.split("&") : []) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = dec(i < 0 ? part : part.slice(0, i)), v = i < 0 ? "" : dec(part.slice(i + 1));
    if (k === null || v === null) { notes.push(`"${part}" is not readable`); continue; }
    if (fields.has(k)) { notes.push(`${k} is given twice: the first is used`); continue; }
    fields.set(k, v);
  }
  return fields;
}

/** The link's version from its fields: 1 without `v`, VERSION, or null (unknown, with a note). */
export function readVersion(fields, notes = []) {
  if (!fields.has("v")) return 1;
  const v = fields.get("v");
  if (v === String(VERSION)) return VERSION;
  notes.push(`link version "${v}" is not known here (this page writes version ${VERSION}): only its device, patch and route are read`);
  return null;
}

/** A field's comma-separated items, the empty ones left out. */
export const listed = (fields, k) => (fields.get(k) || "").split(",").filter(Boolean);

/** A cable's colour from the link's digits (undefined: none given): an index into the palette, else null (the
 * page gives the next one), with a note for one outside it. */
export function readColor(digits, colors, text, notes = []) {
  if (digits === undefined) return null;
  const color = +digits;
  if (color < colors) return color;
  notes.push(`cable "${text}": colour ${color} is not one of the ${colors}: the next one is used`);
  return null;
}

/** The values of `vals`, [[key, value]] in their order: each key:0..1 (keyed as `key` reads them, `ID` by
 * default), the first of a key given twice. */
export function readVals(items, notes = [], key = new RegExp(`^${ID}$`)) {
  const out = [], seen = new Set();
  for (const s of items) {
    const i = s.indexOf(":"), k = i < 0 ? null : s.slice(0, i);
    if (k === null || !key.test(k)) { notes.push(`value "${s}" is not control:0..1`); continue; }
    const t = s.slice(i + 1), v = t.trim() === "" ? NaN : Number(t);
    if (!(Number.isFinite(v) && v >= 0 && v <= 1)) { notes.push(`value "${s}" is not between 0 and 1`); continue; }
    if (seen.has(k)) { notes.push(`${k} is given twice: the first is used`); continue; }
    seen.add(k);
    out.push([k, v]);
  }
  return out;
}

/**
 * The hash's parts: {version, device, patch, route, cables: [{from, to, color}], vals: [[key, value]], notes}.
 * Absent parts are null (cables and vals: empty); what cannot be read is left out, with a note (a short
 * sentence) in `notes`, never an exception. `colors`: the palette's length (a colour outside it is null, noted).
 * `rack`: the rack page reads this form too (web/rack-state.js) and words the `rack` key's note itself.
 */
export function parseHash(text, { colors = 7, rack = false } = {}) {
  const out = { version: 1, device: null, patch: null, route: null, cables: [], vals: [], notes: [] };
  const note = (s) => out.notes.push(s);
  const fields = readFields(text, out.notes);
  out.version = readVersion(fields, out.notes);
  for (const k of ["device", "patch", "route"]) {
    if (!fields.has(k)) continue;
    const v = fields.get(k);
    if (NAME.test(v)) out[k] = v; else note(`${k} "${v}" is not a name`);
  }
  for (const k of fields.keys()) {
    if (["v", "device", "patch", "route", "cables", "vals"].includes(k)) continue;
    if (k === "rack" && rack) continue;
    note(k === "rack" ? "several devices (rack) open on the rack page (rack.html): only one device is read here" : `"${k}" is not part of a link`);
  }
  if (out.version !== VERSION) {
    for (const k of ["cables", "vals"]) if (fields.has(k)) note(`${k} need v=${VERSION}: left out`);
    return out;
  }
  for (const c of listed(fields, "cables")) {
    const m = CABLE.exec(c);
    if (!m) { note(`cable "${c}" is not jack-jack.colour${c.includes(".") && /^\d+\./.test(c) ? (rack ? " (a cable between devices needs a rack)" : " (cables between devices open on the rack page)") : ""}`); continue; }
    out.cables.push({ from: m[1], to: m[2], color: readColor(m[3], colors, c, out.notes) });
  }
  out.vals = readVals(listed(fields, "vals"), out.notes);
  return out;
}
