import { describe, it, expect, vi } from 'vitest';
import { parseShareParams, buildShareUrl, clampPercent, sendAllParameters, percentToMidi } from './shareLink';

const parameters = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 2, name: 'C', io: 'output', type: 'float' },
  { id: 80, name: 'Push', io: 'input', type: 'bool' },
];

describe('clampPercent', () => {
  it('rounds and clamps numbers and refuses the rest', () => {
    expect(clampPercent('50')).toBe(50);
    expect(clampPercent('49.6')).toBe(50);
    expect(clampPercent('250')).toBe(100);
    expect(clampPercent('-5')).toBe(0);
    ['', 'abc', '1e3', 'NaN', 'Infinity', '5%', null, undefined, {}].forEach(v => expect(clampPercent(v)).toBeNull());
  });
});

describe('buildShareUrl', () => {
  it('carries the float input values and the audio input to the Play tab', () => {
    const url = buildShareUrl({ origin: 'https://x.org', seoName: 'My_Patch', parameters, values: { 0: 64, 1: 12 }, input: 'gtr-jazz' });
    expect(url).toBe('https://x.org/patch/My_Patch?p0=64&p1=12&input=gtr-jazz#Play');
  });

  it('gives values that were never set as 0, leaves out outputs and buttons, and drops an unknown input', () => {
    const url = buildShareUrl({ origin: 'https://x.org', seoName: 'P', parameters, values: {}, input: 'nope' });
    expect(url).toBe('https://x.org/patch/P?p0=0&p1=0#Play');
  });

  it('round-trips through parseShareParams', () => {
    const url = new URL(buildShareUrl({ origin: 'https://x.org', seoName: 'P', parameters, values: { 0: 7, 1: 100 }, input: 'mic' }));
    expect(parseShareParams(url.search, parameters)).toEqual({ values: { 0: 7, 1: 100 }, input: 'mic' });
  });
});

describe('parseShareParams', () => {
  it('clamps values to 0 to 100', () => {
    expect(parseShareParams('?p0=150&p1=-20', parameters).values).toEqual({ 0: 100, 1: 0 });
  });

  it('ignores malformed values, unknown names and ids the patch does not have', () => {
    const r = parseShareParams('?p0=abc&p1=&px=5&q=3&p2=50&p80=50&p7=10&p123=5&p01x=1&input=bogus', parameters);
    expect(r).toEqual({ values: {}, input: null });
  });

  it('keeps every id below 40 when the patch is not known', () => {
    expect(parseShareParams('?p7=10&p40=5').values).toEqual({ 7: 10 });
  });

  it('reads the audio input', () => {
    expect(parseShareParams('?input=none').input).toBe('none');
    expect(parseShareParams('?input=electro-beat').input).toBe('electro-beat');
    expect(parseShareParams('?input=../x').input).toBeNull();
  });

  it('copes with no query', () => {
    expect(parseShareParams('', parameters)).toEqual({ values: {}, input: null });
    expect(parseShareParams(undefined, parameters)).toEqual({ values: {}, input: null });
  });
});

describe('sendAllParameters', () => {
  it('sends every float input as 0 to 127, 0 for the ones never set', () => {
    const set = vi.fn();
    sendAllParameters(parameters, { 0: 100 }, set);
    expect(set.mock.calls.map(c => c[0])).toEqual([{ id: 0, value: 127 }, { id: 1, value: 0 }]);
    expect(percentToMidi(50)).toBe(64);
  });
});
