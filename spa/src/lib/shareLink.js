// Shareable links to a patch's Play tab (DEL15). The link carries the knob values and the audio input as
// query parameters on the patch page:
//
//   /patch/<seoName>?p0=64&p1=12&input=gtr-jazz#Play
//
// pN is the value of the float parameter with id N, in percent (0 to 100); input is 'none', 'mic' or the name
// of one of the audio loops. Whatever is read from a link is validated: values are clamped to 0 to 100,
// anything unknown or malformed is ignored. A shared link never turns sound or MIDI on.
//
// An A/B compare (lib/compare) adds cmp=<seoName of the second patch> and side=a|b (the side that is heard):
//
//   /patch/<seoName>?p0=64&cmp=Other_Patch&side=b#Compare
//
// Links without cmp, which is every link made before the compare, open as before.
import { AUDIO_FILE_INPUTS } from 'containers/PatchPreview/audioInputs';

export const AUDIO_INPUT_VALUES = ['none', 'mic'].concat(AUDIO_FILE_INPUTS.map(i => i.value));

// The device takes knob values as 0 to 127; the page shows them as percent.
export const percentToMidi = percent => Math.round(percent * 1.27);

const NUMBER = /^-?\d+(\.\d+)?$/;

// Percent from a text: a number, rounded and clamped to 0 to 100; null for anything else.
export function clampPercent(text) {
  if (typeof text === 'number') text = String(text);
  if (typeof text !== 'string' || !NUMBER.test(text.trim())) return null;
  const n = Number(text);
  if (!isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

// The float input parameters of a patch that a link can carry: knobs 0 to 39 that the device understands.
export function shareableParameters(parameters) {
  return (parameters || []).filter(p => p && p.type === 'float' && p.io !== 'output'
    && Number.isInteger(p.id) && p.id >= 0 && p.id < 40);
}

// { values: { id: percent }, input: string | null } from a query string ('?p0=64&input=mic').
// With `parameters` (the patch's), only the ids that the patch has are kept.
export function parseShareParams(search, parameters) {
  const result = { values: {}, input: null };
  let query;
  try { query = new URLSearchParams(search || ''); } catch (e) { return result; }
  const allowed = parameters ? new Set(shareableParameters(parameters).map(p => p.id)) : null;
  query.forEach((text, key) => {
    const m = /^p(\d{1,2})$/.exec(key);
    if (!m) return;
    const id = Number(m[1]);
    if (id >= 40 || (allowed && !allowed.has(id))) return;
    const percent = clampPercent(text);
    if (percent !== null) result.values[id] = percent;
  });
  const input = query.get('input');
  if (input !== null && AUDIO_INPUT_VALUES.includes(input)) result.input = input;
  return result;
}

const SEO_NAME = /^[\w-]{1,255}$/;

// { seoName, side: 'A' | 'B' } from a query string, or null when it has no valid cmp.
export function parseCompareParams(search) {
  let query;
  try { query = new URLSearchParams(search || ''); } catch (e) { return null; }
  const seoName = query.get('cmp');
  if (seoName === null || !SEO_NAME.test(seoName)) return null;
  return { seoName, side: String(query.get('side') || '').toLowerCase() === 'b' ? 'B' : 'A' };
}

// The link to a patch's Play tab with the given values ({ id: percent }) and audio input, and with `compare`
// ({ seoName, side }) the second patch of an A/B compare, to its Compare tab.
export function buildShareUrl({ origin, seoName, parameters, values, input, compare }) {
  const query = new URLSearchParams();
  shareableParameters(parameters)
    .sort((a, b) => a.id - b.id)
    .forEach(p => {
      const percent = clampPercent(values && values[p.id] !== undefined ? values[p.id] : 0);
      query.set('p' + p.id, String(percent === null ? 0 : percent));
    });
  if (input && input !== 'none' && AUDIO_INPUT_VALUES.includes(input)) query.set('input', input);
  if (compare && compare.seoName && SEO_NAME.test(compare.seoName)) {
    query.set('cmp', compare.seoName);
    query.set('side', compare.side === 'B' ? 'b' : 'a');
  }
  const q = query.toString();
  return origin + '/patch/' + encodeURIComponent(seoName) + (q ? '?' + q : '') + (compare && compare.seoName && SEO_NAME.test(compare.seoName) ? '#Compare' : '#Play');
}

// Send every float input parameter to the target device, with the current value or 0.
// `setParameter` is lib/owlCmd's.
export function sendAllParameters(parameters, values, setParameter) {
  shareableParameters(parameters).forEach(p => {
    const percent = clampPercent(values && values[p.id] !== undefined ? values[p.id] : 0);
    setParameter({ id: p.id, value: percentToMidi(percent === null ? 0 : percent) });
  });
}
