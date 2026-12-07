// The Rack page's library catalogue (owl-gen-patches docs/rack-library.md sections 8 and 9, D195): a library
// patch's details as the rack's PatchSpec, its default device, and the catalogue's calls.
import { describe, expect, it } from 'vitest';
import { specOf, defaultDeviceOf, parameterLetters, buttonOf, libraryCatalogue, MODULAR_NOTE, DEVICE_ORDER } from './libraryCatalogue';

const float = (id, name, io = 'input') => ({ id, name, io, type: 'float' });
const bool = (id, name, io = 'input') => ({ id, name, io, type: 'bool' });
const patch = (parameters, more = {}) => ({ _id: 'p1', name: 'A Patch', seoName: 'A_Patch', author: { name: 'Someone' },
  description: 'It does things.', parameters, jsAvailable: true, ...more });

describe('the parameter and button ids', () => {
  it('names the 40 float ids as OwlProgram does', () => {
    expect([0, 4, 7, 8, 15, 16, 23, 24, 39].map(parameterLetters)).toEqual(['A', 'E', 'H', 'AA', 'AH', 'BA', 'BH', 'CA', 'DH']);
    expect([40, -1, 1.5, 80].map(parameterLetters)).toEqual([null, null, null, null]);
  });

  it('maps the library button ids 80-87 to OwlProgram buttons', () => {
    expect(buttonOf(80, 'input')).toEqual({ id: 'BUTTON_A', button: 4 });
    expect(buttonOf(81, 'input')).toEqual({ id: 'BUTTON_B', button: 5 });
    expect(buttonOf(87, 'input')).toEqual({ id: 'BUTTON_H', button: 11 });
    expect(buttonOf(80, 'output')).toEqual({ id: 'PUSHBUTTON', button: 1 });
    expect(buttonOf(82, 'output')).toEqual({ id: 'BUTTON_C', button: 6 });
    expect(buttonOf(88, 'input')).toBe(null);
  });
});

describe('specOf', () => {
  it('maps float inputs to parameters by id, 0..1 with no init (the build\'s own value, D207)', () => {
    const s = specOf(patch([float(0, 'Gain'), float(9, 'Tone')]));
    expect(s.model).toBe('A_Patch');
    expect(s.parameters).toEqual([
      { name: 'Gain', id: 'A', pid: 0, min: 0, max: 1, step: 0.001, unit: '', scale: 'linear' },
      { name: 'Tone', id: 'AB', pid: 9, min: 0, max: 1, step: 0.001, unit: '', scale: 'linear' },
    ]);
    expect(s.description).toBe('A Patch by Someone: It does things.');
  });

  it('maps bool inputs to buttons and outputs to CV and gate outs', () => {
    const s = specOf(patch([float(0, 'In'), bool(80, 'Go'), float(5, 'Env>', 'output'), bool(80, 'Gate', 'output')]));
    expect(s.buttons).toEqual([{ name: 'Go', id: 'BUTTON_A', button: 4, kind: 'trigger' }]);
    expect(s.outputs).toEqual([{ name: 'Env>', id: 'PARAMETER_F', pid: 5 }, { name: 'Gate', id: 'PUSHBUTTON', button: 1 }]);
  });

  it('leaves out repeated and unknown ids, and names an unnamed parameter by its id', () => {
    const s = specOf(patch([float(0, 'One'), float(0, 'Again'), float(50, 'Far'), { id: 2, io: 'input', type: 'float' }, null]));
    expect(s.parameters.map((p) => `${p.id}:${p.name}`)).toEqual(['A:One', 'C:C']);
  });

  it('has no device mapping, and marks the Modular untested', () => {
    const s = specOf(patch([float(0, 'Gain')]));
    expect(s.devices).toBeUndefined();
    expect(s.firmware).toEqual({ Modular: { note: MODULAR_NOTE } });
  });
});

describe('the default device', () => {
  it('is the Modular, whatever the inputs', () => {
    expect(defaultDeviceOf(specOf(patch([float(0, 'A'), float(4, 'E')])))).toBe('Modular');
    expect(defaultDeviceOf(specOf(patch([])))).toBe('Modular');
    expect(defaultDeviceOf(specOf(patch([float(0, 'A'), float(5, 'F')])))).toBe('Modular');
  });

  it('is the first OLED device that fits a screen patch, which the Modular cannot play', () => {
    const screen = { ...specOf(patch([float(0, 'A'), float(5, 'F')])), screen: true };
    expect(defaultDeviceOf(screen)).toBe('Genius');
  });

  it('offers the generic device last, and never chooses it', () => {
    expect(DEVICE_ORDER).toEqual(['Modular', 'Lich', 'Genius', 'Magus', 'Witch', 'Generic']);
    const forty = patch(Array.from({ length: 40 }, (_, i) => float(i, `P${i}`)));
    expect(specOf(forty).parameters.length).toBe(40);
    expect(defaultDeviceOf(specOf(forty))).toBe('Modular');
    expect(defaultDeviceOf(specOf(patch([])))).not.toBe('Generic');
  });
});

describe('the catalogue', () => {
  const answer = (status, body, text = '') => ({ ok: status === 200, status, json: async () => body, text: async () => text });

  it('describes a patch once from GET /patch/?seoName= and fetches its web build', async () => {
    const calls = [];
    const fetchFn = async (url) => {
      calls.push(url);
      if (url.startsWith('/api/patch/')) return answer(200, { success: true, result: patch([float(0, 'Gain')]) });
      if (url === '/api/builds/p1?format=js&download=0') return answer(200, null, 'var Module;');
      return answer(404, { message: 'no' });
    };
    const cat = libraryCatalogue({ api: '/api', fetchFn });
    const ref = { library: 'p1', seoName: 'A_Patch' };
    expect(await cat.list()).toEqual([]);
    expect((await cat.describe(ref)).parameters[0].name).toBe('Gain');
    expect(await cat.code(ref, null)).toBe('var Module;');
    expect(calls).toEqual(['/api/patch/?seoName=A_Patch', '/api/builds/p1?format=js&download=0']);
  });

  it('refuses a patch with no web build, and names a link\'s patch by its seoName', async () => {
    const fetchFn = async () => answer(200, { success: true, result: patch([], { jsAvailable: false }) });
    const cat = libraryCatalogue({ api: '/api', fetchFn, patches: () => [{ _id: 'p1', seoName: 'A_Patch' }] });
    await expect(cat.describe({ seoName: 'A_Patch' })).rejects.toThrow(/no web build/);
    expect(cat.refOf('A_Patch')).toEqual({ library: 'p1', seoName: 'A_Patch' });
    expect(cat.refOf('Other')).toEqual({ seoName: 'Other' });
  });

  it('rejects when the API says the patch is not found', async () => {
    const cat = libraryCatalogue({ api: '/api', fetchFn: async () => answer(404, { message: 'Patch not found.', status: 404 }) });
    await expect(cat.describe({ seoName: 'Nope' })).rejects.toThrow('Patch not found.');
  });
});
