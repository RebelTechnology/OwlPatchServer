import { describe, expect, it } from 'vitest';
import { validate } from './compositionDescriptor';
import {
  addFx, assign, boxFromPatch, controlOf, emptyDocument, fromSaved, moveFx, problems, reconnect, removeFx, setTarget, toBody,
  toDescriptor, unassign,
} from './composition';

const patch = (name, extra = {}) => ({
  _id: 'a'.repeat(24), name, seoName: name.replace(/\W+/g, '_'), compilationType: 'cpp', inputs: 2, outputs: 2,
  parameters: [{ id: 0, name: 'Gain', io: 'input', type: 'float' }, { id: 1, name: 'Tone', io: 'input', type: 'float' }],
  ...extra,
});

const chainOf = (...patches) => patches.reduce((doc, p) => addFx(doc, p), { ...emptyDocument(), name: 'Chain' });

describe('boxFromPatch', () => {
  it('takes the ports, language and float knobs from the library patch', () => {
    const { box, ref } = boxFromPatch(patch('Synthetic Gain', {
      _id: 'b'.repeat(24), inputs: 1, outputs: 2,
      parameters: [
        { id: 0, name: 'Gain', io: 'input', type: 'float' },
        { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' },
        { id: 2, name: 'Level', io: 'output', type: 'float' },
        { id: 40, name: 'Too far', io: 'input', type: 'float' },
        { id: 3, name: 'Wet / dry mix', io: 'input', type: 'float' },
      ],
    }));
    expect(box).toEqual({
      id: 'Synthetic_Gain', language: 'cpp', inputs: 1, outputs: 2, inPlace: true,
      parameters: [
        { name: 'Gain', min: 0, max: 1, default: 0.5, unit: '' },
        { name: 'Wet_dry_mix', min: 0, max: 1, default: 0.5, unit: '' },
      ],
    });
    expect(ref).toEqual({ patchId: 'b'.repeat(24), seoName: 'Synthetic_Gain', name: 'Synthetic Gain' });
  });

  it('gives a patch with no audio ports one channel, and maps heavy to pd', () => {
    const { box } = boxFromPatch(patch('Drone', { compilationType: 'heavy', inputs: 0, outputs: 0 }));
    expect(box).toMatchObject({ language: 'pd', inputs: 1, outputs: 1 });
  });

  it('makes identifiers from names that are not', () => {
    const { box } = boxFromPatch(patch('3 Band EQ', { seoName: '3_Band_EQ', parameters: [{ id: 0, name: '1st band', io: 'input', type: 'float' }, { id: 1, name: '1st band', io: 'input', type: 'float' }] }));
    expect(box.id).toBe('fx3_Band_EQ');
    expect(box.parameters.map((p) => p.name)).toEqual(['p1st_band', 'p1st_band_2']);
    expect(validate(toDescriptor({ ...emptyDocument(), chain: [box] }))).toEqual([]);
  });

  it('refuses a patch the compiler has no language for', () => {
    expect(boxFromPatch(patch('Saw', { compilationType: 'maximilian' })).error).toMatch(/maximilian patch/);
    expect(addFx(emptyDocument(), patch('Pd', { compilationType: 'pdlang' })).error).toMatch(/pdlang/);
  });
});

describe('the chain', () => {
  it('adds fx in order, with ids that stay unique', () => {
    const doc = chainOf(patch('Gain'), patch('Delay'), patch('Gain'));
    expect(doc.chain.map((b) => b.id)).toEqual(['Gain', 'Delay', 'Gain_2']);
    expect(Object.keys(doc.boxes)).toEqual(['Gain', 'Delay', 'Gain_2']);
  });

  it('moves a box, kept inside the chain', () => {
    const doc = chainOf(patch('A'), patch('B'), patch('C'));
    expect(moveFx(doc, 'C', -1).chain.map((b) => b.id)).toEqual(['A', 'C', 'B']);
    expect(moveFx(doc, 'A', 1).chain.map((b) => b.id)).toEqual(['B', 'A', 'C']);
    expect(moveFx(doc, 'A', -1)).toBe(doc);
    expect(moveFx(doc, 'C', 5)).toBe(doc);
    expect(moveFx(doc, 'A', 9)).not.toBe(doc);
    expect(moveFx(doc, 'A', 9).chain.map((b) => b.id)).toEqual(['B', 'C', 'A']);
  });

  it('removes a box with its references and assignments', () => {
    let doc = chainOf(patch('A'), patch('B'));
    doc = assign(assign(doc, 'A', 'A', 'Gain'), 'B', 'B', 'Gain');
    const out = removeFx(doc, 'A');
    expect(out.chain.map((b) => b.id)).toEqual(['B']);
    expect(Object.keys(out.boxes)).toEqual(['B']);
    expect(out.assignments).toEqual([{ control: 'B', targets: [{ box: 'B', parameter: 'Gain', scale: 1, offset: 0 }] }]);
  });
});

describe('assignments', () => {
  it('assigns one control to several parameters, over each range', () => {
    let doc = chainOf(patch('A'), patch('B'));
    doc = assign(doc, 'B', 'B', 'Tone');
    doc = assign(doc, 'A', 'A', 'Gain');
    doc = assign(doc, 'A', 'B', 'Gain');
    expect(doc.assignments.map((a) => a.control)).toEqual(['A', 'B']);
    expect(doc.assignments[0].targets).toEqual([
      { box: 'A', parameter: 'Gain', scale: 1, offset: 0 },
      { box: 'B', parameter: 'Gain', scale: 1, offset: 0 },
    ]);
    expect(controlOf(doc, 'B', 'Tone')).toBe('B');
    expect(controlOf(doc, 'A', 'Tone')).toBeNull();
  });

  it('gives a parameter one control', () => {
    const doc = assign(chainOf(patch('A')), 'A', 'A', 'Gain');
    expect(assign(doc, 'A', 'A', 'Gain')).toBe(doc);
    expect(assign(doc, 'B', 'A', 'Gain').error).toMatch(/already driven by control A/);
    expect(assign(doc, 'Z', 'A', 'Tone').error).toBeTruthy();
    expect(assign(doc, 'A', 'A', 'Nope').error).toBeTruthy();
  });

  it('sets scale and offset, and unassigns', () => {
    let doc = assign(assign(chainOf(patch('A')), 'A', 'A', 'Gain'), 'A', 'A', 'Tone');
    doc = setTarget(doc, 'A', 'A', 'Gain', { scale: 0.5, offset: 0.25 });
    expect(doc.assignments[0].targets[0]).toEqual({ box: 'A', parameter: 'Gain', scale: 0.5, offset: 0.25 });
    doc = unassign(unassign(doc, 'A', 'A', 'Gain'), 'A', 'A', 'Tone');
    expect(doc.assignments).toEqual([]);
    expect(toDescriptor(doc).assignments).toBeUndefined();
  });
});

describe('reconnecting a cable', () => {
  const base = () => assign(assign(chainOf(patch('A'), patch('B')), 'A', 'A', 'Gain'), 'A', 'A', 'Tone');

  it('makes a new cable', () => {
    expect(controlOf(reconnect(base(), 'C', 'B', 'Gain'), 'B', 'Gain')).toBe('C');
  });

  it('moves a cable to another parameter, which takes that parameter\'s range', () => {
    const doc = reconnect(base(), 'A', 'B', 'Gain', { box: 'A', parameter: 'Gain' });
    expect(controlOf(doc, 'A', 'Gain')).toBeNull();
    expect(doc.assignments[0].targets.map((t) => `${t.box}.${t.parameter}`)).toEqual(['A.Tone', 'B.Gain']);
  });

  it('moves a cable to another control on the same parameter and keeps its scale and offset', () => {
    const tuned = setTarget(base(), 'A', 'A', 'Gain', { scale: 0.5, offset: 0.25 });
    const doc = reconnect(tuned, 'D', 'A', 'Gain', { box: 'A', parameter: 'Gain' });
    expect(controlOf(doc, 'A', 'Gain')).toBe('D');
    expect(doc.assignments.find((a) => a.control === 'D').targets).toEqual([{ box: 'A', parameter: 'Gain', scale: 0.5, offset: 0.25 }]);
    expect(controlOf(doc, 'A', 'Tone')).toBe('A');
  });

  it('leaves the document alone on the same cable, and refuses a parameter another control drives', () => {
    const doc = base();
    expect(reconnect(doc, 'A', 'A', 'Gain', { box: 'A', parameter: 'Gain' })).toBe(doc);
    const two = assign(doc, 'B', 'B', 'Gain');
    expect(reconnect(two, 'A', 'B', 'Gain', { box: 'A', parameter: 'Gain' }).error).toMatch(/already driven by control B/);
  });
});

describe('the saved document', () => {
  it('writes a descriptor that validates, and reads it back', () => {
    let doc = chainOf(patch('Gain'), patch('Delay', { inputs: 2, outputs: 2 }));
    doc = setTarget(assign(assign(doc, 'A', 'Gain', 'Gain'), 'A', 'Delay', 'Tone'), 'A', 'Delay', 'Tone', { scale: 0.5, offset: 0.25 });
    const body = toBody({ ...doc, name: '  My chain ' });
    expect(body.name).toBe('My chain');
    expect(validate(body.descriptor)).toEqual([]);
    expect(body.descriptor.frame).toMatchObject({ inputs: 2, outputs: 2, blockSize: 64, sampleRate: 48000 });
    expect(body.descriptor.frame.controls.map((c) => c.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    expect(problems(doc)).toEqual([]);
    const again = fromSaved({ name: 'Chain', descriptor: JSON.parse(JSON.stringify(body.descriptor)), boxes: body.boxes });
    expect(again).toEqual(doc);
  });

  it('takes the frame channels from the ends of the chain', () => {
    const doc = chainOf(patch('Mono', { inputs: 1, outputs: 1 }));
    expect(toDescriptor(doc).frame).toMatchObject({ inputs: 1, outputs: 1 });
  });

  it('says what is wrong: no fx, no name, channels that do not meet', () => {
    expect(problems(emptyDocument())).toEqual(['Add at least one fx to the chain.', 'Give the composition a name.']);
    const bad = chainOf(patch('Mono', { inputs: 1, outputs: 1 }), patch('Stereo'));
    expect(problems(bad).join('\n')).toMatch(/chain\[1\]\.inputs: 2 does not match the 1 outputs of the previous box "Mono"/);
    expect(problems({ ...chainOf(patch('A')), name: ' ' })).toEqual(['Give the composition a name.']);
  });
});
