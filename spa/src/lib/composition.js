// The composition editor's document: a series chain of library fx and the hardware controls that drive their
// parameters. Every function is pure and returns a new document, or { error } when the change is not allowed.
//
//   { name, chain: [box], boxes: { [boxId]: { patchId, seoName, name } }, assignments: [{ control, targets }] }
//
// `chain` and `assignments` are the composition descriptor's (composition/docs/descriptor.md); `boxes` is what the
// descriptor does not hold: the library patch each box is. toDescriptor and toBody make what the API stores.

import { validate } from './compositionDescriptor';

export const BLOCK_SIZE = 64;
export const SAMPLE_RATE = 48000;

/** The hardware controls of an OWL: its eight knobs, A to H, which the composition compiler drives. */
export const CONTROLS = 'ABCDEFGH'.split('').map((id) => ({ id, name: 'Parameter ' + id }));

// the library's compilation types the composition compiler has a language for
const LANGUAGE_OF = { cpp: 'cpp', faust: 'faust', pd: 'pd', heavy: 'pd', gen: 'gen', soul: 'soul' };

// a library parameter id is a float knob 0..39 (A..H, AA..DH), as in the rack
const isKnob = (p) => p && p.io !== 'output' && p.type !== 'bool' && Number.isInteger(Number(p.id)) && Number(p.id) >= 0 && Number(p.id) <= 39;

const identifier = (text, fallback) => {
  let id = String(text || '').trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+(?=.)|_+$/g, '');
  if (!id) id = fallback;
  return /^[A-Za-z_]/.test(id) ? id : fallback + id;
};

const unique = (id, taken) => {
  if (!taken.includes(id)) return id;
  let n = 2;
  while (taken.includes(`${id}_${n}`)) n++;
  return `${id}_${n}`;
};

export function emptyDocument() {
  return { name: '', chain: [], boxes: {}, assignments: [] };
}

/**
 * The box and the library reference for a library patch (a GET /patch/?seoName= result), whose ports and
 * parameters are the patch's own: its channel counts (at least one: a descriptor has no box without audio) and
 * its float knobs, each 0..1 and starting in the middle. Buttons are not parameters: every box gets the
 * device's buttons. { error } for a patch the composition compiler has no language for.
 */
export function boxFromPatch(patch, taken = []) {
  const type = String(patch.compilationType || 'cpp').toLowerCase();
  const language = LANGUAGE_OF[type];
  if (!language) return { error: `${patch.name} is a ${type} patch, which a composition cannot use.` };
  const names = [];
  const parameters = (Array.isArray(patch.parameters) ? patch.parameters : []).filter(isKnob).map((p) => {
    const name = unique(identifier(p.name, 'p'), names);
    names.push(name);
    return { name, min: 0, max: 1, default: 0.5, unit: '' };
  });
  const box = {
    id: unique(identifier(patch.seoName || patch.name, 'fx'), taken),
    language,
    inputs: Math.max(1, Number(patch.inputs) || 0),
    outputs: Math.max(1, Number(patch.outputs) || 0),
    inPlace: true,
    parameters,
  };
  return { box, ref: { patchId: patch._id, seoName: patch.seoName, name: patch.name } };
}

/** The document with the library patch added at the end of the chain. */
export function addFx(doc, patch) {
  const made = boxFromPatch(patch, doc.chain.map((b) => b.id));
  if (made.error) return { error: made.error };
  return { ...doc, chain: [...doc.chain, made.box], boxes: { ...doc.boxes, [made.box.id]: made.ref } };
}

/** The box moved `by` places along the chain (negative: towards the input), kept inside it. */
export function moveFx(doc, id, by) {
  const from = doc.chain.findIndex((b) => b.id === id);
  if (from < 0) return doc;
  const to = Math.max(0, Math.min(doc.chain.length - 1, from + by));
  if (to === from) return doc;
  const chain = doc.chain.slice();
  chain.splice(to, 0, chain.splice(from, 1)[0]);
  return { ...doc, chain };
}

const prune = (assignments) => assignments.filter((a) => a.targets.length > 0);

/** The box removed, with the assignments to its parameters. */
export function removeFx(doc, id) {
  const boxes = { ...doc.boxes };
  delete boxes[id];
  const assignments = prune(doc.assignments.map((a) => ({ ...a, targets: a.targets.filter((t) => t.box !== id) })));
  return { ...doc, chain: doc.chain.filter((b) => b.id !== id), boxes, assignments };
}

const parameterOf = (doc, box, name) => {
  const b = doc.chain.find((c) => c.id === box);
  return b ? b.parameters.find((p) => p.name === name) || null : null;
};

/** The control that drives the parameter, or null. */
export function controlOf(doc, box, parameter) {
  const a = doc.assignments.find((x) => x.targets.some((t) => t.box === box && t.parameter === parameter));
  return a ? a.control : null;
}

/**
 * The control assigned to the parameter, over the parameter's whole range (scale max - min, offset min). A
 * parameter has one control: { error } when another drives it. A control keeps the order its targets were added in;
 * the assignments are in the order of the controls.
 */
export function assign(doc, control, box, parameter) {
  const p = parameterOf(doc, box, parameter);
  if (!p || !CONTROLS.some((c) => c.id === control)) return { error: 'There is no such control or parameter.' };
  const driver = controlOf(doc, box, parameter);
  if (driver === control) return doc;
  if (driver) return { error: `${box} ${parameter} is already driven by control ${driver}.` };
  const target = { box, parameter, scale: p.max - p.min, offset: p.min };
  const found = doc.assignments.find((a) => a.control === control);
  const assignments = found
    ? doc.assignments.map((a) => (a === found ? { ...a, targets: [...a.targets, target] } : a))
    : [...doc.assignments, { control, targets: [target] }];
  const order = CONTROLS.map((c) => c.id);
  return { ...doc, assignments: assignments.sort((a, b) => order.indexOf(a.control) - order.indexOf(b.control)) };
}

/** The control's assignment to the parameter removed. */
export function unassign(doc, control, box, parameter) {
  const assignments = prune(doc.assignments.map((a) => (a.control !== control ? a
    : { ...a, targets: a.targets.filter((t) => !(t.box === box && t.parameter === parameter)) })));
  return { ...doc, assignments };
}

/**
 * A cable moved to `control` and the parameter (box, parameter). `from` is the parameter the cable was on ({ box,
 * parameter }, null for a new cable). A cable moved to another control on the same parameter keeps its scale and
 * offset; one moved to another parameter takes that parameter's range. { error } when another control drives it.
 */
export function reconnect(doc, control, box, parameter, from = null) {
  if (!from) return assign(doc, control, box, parameter);
  const same = from.box === box && from.parameter === parameter;
  const old = controlOf(doc, from.box, from.parameter);
  if (!old) return assign(doc, control, box, parameter);
  if (same && old === control) return doc;
  const kept = same ? doc.assignments.find((a) => a.control === old).targets.find((t) => t.box === box && t.parameter === parameter) : null;
  const next = assign(unassign(doc, old, from.box, from.parameter), control, box, parameter);
  if (next.error) return next;
  return kept ? setTarget(next, control, box, parameter, { scale: kept.scale, offset: kept.offset }) : next;
}

/** The scale and/or offset of a control's target, as numbers. */
export function setTarget(doc, control, box, parameter, change) {
  const assignments = doc.assignments.map((a) => (a.control !== control ? a : {
    ...a,
    targets: a.targets.map((t) => (t.box === box && t.parameter === parameter ? { ...t, ...change } : t)),
  }));
  return { ...doc, assignments };
}

/** The composition descriptor: its frame has the channels of the first and last box and the OWL's eight knobs. */
export function toDescriptor(doc) {
  const first = doc.chain[0];
  const last = doc.chain[doc.chain.length - 1];
  const descriptor = {
    version: 1,
    frame: {
      inputs: first ? first.inputs : 2,
      outputs: last ? last.outputs : 2,
      blockSize: BLOCK_SIZE,
      sampleRate: SAMPLE_RATE,
      controls: CONTROLS.map((c) => ({ ...c })),
    },
    chain: doc.chain,
  };
  if (doc.assignments.length) descriptor.assignments = doc.assignments;
  return descriptor;
}

/** What POST and PUT /compositions take. */
export function toBody(doc) {
  return { name: (doc.name || '').trim(), descriptor: toDescriptor(doc), boxes: doc.boxes };
}

/** Why the document cannot be saved: the descriptor validator's messages, and a name is needed. [] when it can. */
export function problems(doc) {
  const errors = [];
  if (!doc.chain.length) errors.push('Add at least one fx to the chain.');
  else errors.push(...validate(toDescriptor(doc)));
  if (!(doc.name || '').trim()) errors.push('Give the composition a name.');
  return errors;
}

/** The document for a saved composition (GET /compositions/:id result). */
export function fromSaved(saved) {
  const d = saved.descriptor;
  return { name: saved.name, chain: d.chain, boxes: saved.boxes, assignments: d.assignments || [] };
}
