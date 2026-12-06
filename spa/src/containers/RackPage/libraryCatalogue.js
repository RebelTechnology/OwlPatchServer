// The Rack page's patch source (G6, owl-gen-patches docs/rack-library.md sections 6, 8 and 9, D195, D200):
// the rack component's catalogue over the patch library's API. A ref is { library: <_id>, seoName }; a spec
// is named by the patch's seoName (letters, digits and _, so it fits the rack's link), and described from
// GET /patch/?seoName= (its parameters by OwlProgram id); its code is GET /builds/<_id>?format=js&download=0,
// the library's own web build (D192). list() is empty: the page's search adds patches. As built: D204; the
// parameters' starting values are the build's (D207).
// a relative import (not the 'rack' alias), so that node runs this module as it is (test/rack-worklet.mjs)
import { defaultDevice } from '../../rack/rack-mapping.js';

// the rack's device menu, in order (the component's DEVICE_ORDER); the generic device (owl-gen-patches D209, G6c)
// last, laid out from its patch; the default device skips the Modular and the generic device
export const GENERIC = 'Generic';
export const DEVICE_ORDER = ['Modular', 'Lich', 'Genius', 'Magus', 'Witch', GENERIC];

// the library has no OWL1 build or memory figure per patch (rack-library.md section 8)
export const MODULAR_NOTE = 'Untested on the Modular (64 kB): the library has no OWL1 build or memory figure for this patch, so it may not fit or run there.';

const LETTERS = 'ABCDEFGH';
const GROUPS = ['', 'A', 'B', 'C', 'D'];

/** A float parameter's OwlProgram name (0 'A' ... 7 'H', 8 'AA' ... 39 'DH'), or null past 39. */
export function parameterLetters(pid) {
  if (!Number.isInteger(pid) || pid < 0 || pid > 39) return null;
  return GROUPS[Math.floor(pid / 8)] + LETTERS[pid % 8];
}

/** A bool parameter's button (the library's ids 80-87: BUTTON_1..8, as PatchPreview presses them). As an input,
 * 80 is BUTTON_A (OwlProgram 4; the preview presses PUSHBUTTON with it); as an output, 80 is PUSHBUTTON (1), the
 * gate a patch sets with setButton(PUSHBUTTON). */
export function buttonOf(id, io) {
  if (!Number.isInteger(id) || id < 80 || id > 87) return null;
  const k = id - 80;
  if (io === 'output' && k === 0) return { id: 'PUSHBUTTON', button: 1 };
  return { id: `BUTTON_${LETTERS[k]}`, button: 4 + k };
}

/**
 * A library patch (GET /patch/?seoName= result) as the rack's PatchSpec (data/models.json's model shape): its
 * float inputs as parameters (by id: pid, the knob's 0..1 range, no `init`: they start at the build's own values,
 * D207), its bool inputs as
 * buttons, its outputs (float: CV, bool: gate) as outputs; no device mapping (the component maps it as the
 * firmware does, D195), and the Modular's note. Parameters past the 40 ids, or repeated, are left out.
 */
export function specOf(patch) {
  const parameters = [], buttons = [], outputs = [], seen = new Set();
  for (const p of Array.isArray(patch.parameters) ? patch.parameters : []) {
    if (!p || typeof p !== 'object') continue;
    const id = Number(p.id), io = p.io === 'output' ? 'output' : 'input';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : null;
    if (p.type === 'bool') {
      const b = buttonOf(id, io);
      if (!b || seen.has(`${io}:${b.id}`)) continue;
      seen.add(`${io}:${b.id}`);
      (io === 'output' ? outputs : buttons).push({ name: name || b.id, ...b, ...(io === 'input' ? { kind: 'trigger' } : {}) });
      continue;
    }
    const letters = parameterLetters(id);
    if (!letters || seen.has(`p:${letters}`)) continue;
    seen.add(`p:${letters}`);
    if (io === 'output') {
      outputs.push({ name: name || letters, id: `PARAMETER_${letters}`, pid: id });
    } else {
      // no `init`: the rack takes the build's own value from its first load (owl-gen-patches D207), as on the device
      parameters.push({ name: name || letters, id: letters, pid: id, min: 0, max: 1, step: 0.001, unit: '', scale: 'linear' });
    }
  }
  const author = patch.author && patch.author.name ? ` by ${patch.author.name}` : '';
  const what = typeof patch.description === 'string' && patch.description.trim() ? patch.description.trim() : 'A patch from the library.';
  return {
    model: patch.seoName,
    title: patch.name,
    description: `${patch.name}${author}: ${what}`,
    parameters,
    buttons,
    outputs,
    firmware: { Modular: { note: MODULAR_NOTE } },
  };
}

/** A patch's default device (rack-library.md section 8): the first device on which every input has a control,
 * never the Modular, and never the generic device (the Planner, PLAN.md PH11, cycle 38: the user picks it from the
 * device menu), so it is left out of the order tried: with it, rack-mapping's defaultDevice would choose it for a patch no
 * panel fits. */
export function defaultDeviceOf(spec) {
  // the panels are tried in this order, as the patch page always has: the Witch first
  return defaultDevice(spec, ['Witch', 'Lich', 'Genius', 'Magus']);
}

/**
 * The catalogue: { list, describe, code, refOf } (rack-component.js, D200). `api` the API's base URL
 * (constants' API_END_POINT); `patches()` the store's patch list (refOf names a link's patch by its seoName);
 * `fetchFn` for tests. describe() keeps each patch's details by _id, and `details(ref)` gives them to the page
 * (jsAvailable: whether it has a web build).
 */
export function libraryCatalogue({ api, patches = () => [], fetchFn = (...a) => fetch(...a) }) {
  const details = new Map();
  const getJson = async (url) => {
    const r = await fetchFn(url);
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || body.success === false || !body.result) {
      throw new Error((body && body.message) || `HTTP ${r.status}`);
    }
    return body.result;
  };
  const load = (ref) => {
    if (!ref || typeof ref.seoName !== 'string') return Promise.reject(new Error('not a library patch'));
    const key = ref.library || ref.seoName;
    if (!details.has(key)) {
      const p = getJson(`${api}/patch/?seoName=${encodeURIComponent(ref.seoName)}`);
      details.set(key, p);
      p.catch(() => details.delete(key));
    }
    return details.get(key);
  };
  return {
    list: async () => [],
    describe: async (ref) => {
      const patch = await load(ref);
      if (!patch.jsAvailable) throw new Error(`${patch.name} has no web build`);
      return specOf(patch);
    },
    code: async (ref) => {
      const patch = await load(ref);
      const r = await fetchFn(`${api}/builds/${encodeURIComponent(patch._id)}?format=js&download=0`);
      if (!r.ok) throw new Error(`${patch.name}'s web build: HTTP ${r.status}`);
      return r.text();
    },
    refOf: (name) => {
      const p = patches().find((x) => x.seoName === name);
      return p ? { library: p._id, seoName: p.seoName } : { seoName: name };
    },
    details: load,
  };
}
