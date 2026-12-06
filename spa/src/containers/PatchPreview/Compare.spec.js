import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

vi.mock('lib/owlCmd', () => ({ setParameter: vi.fn() }));
vi.mock('components', () => ({ IconButton: () => null }));
vi.mock('actions', () => ({
  setWebAudioPatchParameter: parameter => ({ type: 'SET_WEB_AUDIO_PATCH_PARAMETER', parameter }),
  setMIDIPatchParameter: parameter => ({ type: 'SET_MIDI_PATCH_PARAMETER', parameter }),
}));

import Compare, { compareTabPath } from './Compare';
import PatchParameters from '../PatchParameters/PatchParameters';

const gainNode = () => ({ gain: { value: 1, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } }, connect: vi.fn(), disconnect: vi.fn() });

const fakeInstance = (name, extra = {}) => {
  const i = {
    name, audioContext: { destination: 'dest', currentTime: 0, createGain: gainNode },
    connectToOutput: vi.fn(), disconnectFromOutput: vi.fn(), addMirror: vi.fn(() => vi.fn()), close: vi.fn(),
    getParameter: () => 0.5, update: vi.fn(), ...extra
  };
  i.ready = Promise.resolve(i);
  return i;
};

// The same knobs and buttons for both patches.
const PARAMS = [
  { id: 0, name: 'Level', io: 'input', type: 'float' },
  { id: 1, name: 'Tone', io: 'input', type: 'float' },
  { id: 80, name: 'Hit', io: 'input', type: 'bool' },
];

const res = (status, body, text) => Promise.resolve({ status, ok: status < 400, json: () => Promise.resolve(body), text: () => Promise.resolve(text) });
const listBody = { result: [{ name: 'Other', seoName: 'Other' }, { name: 'Self', seoName: 'Self' }, { name: 'Silent', seoName: 'Silent' }, { name: 'Third', seoName: 'Third' }] };
const request = vi.fn(path => {
  if (path === '/patches') return res(200, listBody);
  if (path.includes('seoName=Other')) return res(200, { result: { _id: 'b1', name: 'Other', jsAvailable: true, outputs: 2, parameters: PARAMS } });
  if (path.includes('seoName=Third')) return res(200, { result: { _id: 'b3', name: 'Third', jsAvailable: true, outputs: 2, parameters: [] } });
  if (path.includes('seoName=Silent')) return res(200, { result: { _id: 'b2', name: 'Silent', jsAvailable: false } });
  if (path.startsWith('/builds/')) return res(200, null, 'source');
  return res(404, {});
});

const patch = { _id: 'a', seoName: 'Self', name: 'Self', outputs: 2 };

// Stands in for the page's PatchParameters, which stops the sound when it unmounts.
let unmounts = 0;
class SideA extends React.Component {
  componentWillUnmount() { unmounts++; }
  render() { return <div className="a-params" />; }
}

const store = () => createStore(s => s, { owlState: { param: null } });

const setup = (props = {}) => {
  const a = fakeInstance('a');
  const bs = [];
  const createInstance = vi.fn(() => { const b = fakeInstance('b' + bs.length); bs.push(b); return b; });
  const onChange = vi.fn();
  const navigate = vi.fn();
  const s = store();
  const all = { instance: a, patch, soundOn: true, sideA: <SideA />, request, createInstance, onChange, navigate, Parameters: PatchParameters, ...props };
  const tree = more => <Provider store={s}><Compare {...all} {...more} /></Provider>;
  const utils = render(tree());
  return { a, bs, createInstance, onChange, navigate, setSound: on => utils.rerender(tree({ soundOn: on })), ...utils };
};

const q = (c, sel) => c.querySelector(sel);
const pickB = async (container, seoName = 'Other') => {
  await waitFor(() => expect(container.querySelector(`.compare-side-b [data-seo-name="${seoName}"]`)).not.toBeNull());
  fireEvent.click(container.querySelector(`.compare-side-b [data-seo-name="${seoName}"]`));
};
const pressed = c => [...c.querySelectorAll('.compare-pick')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);

afterEach(() => { cleanup(); unmounts = 0; vi.clearAllMocks(); delete globalThis.__owlCompare; });

describe('Compare', () => {
  it('has no A/B switch bar and no Leave compare, and no RECORD note', async () => {
    const { container } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(q(container, '.compare-bar, .compare-switch, .compare-leave')).toBeNull();
    expect(container.textContent).not.toMatch(/Leave compare/i);
    expect(container.textContent).not.toMatch(/RECORD/);
  });

  it('chooses the second patch with the sound off, and runs it once the sound is on', async () => {
    const { container, createInstance, setSound, a } = setup({ soundOn: false });
    expect(q(container, '.compare-side-b .compare-search')).not.toBeNull();
    await pickB(container);
    expect(q(container, '.compare-side-b .compare-side-name').textContent).toBe('Other');
    expect(q(container, '.compare-pending').textContent).toMatch(/Turn SOUND on to hear Other/);
    expect(q(container, '.compare').dataset.status).toBe('waiting');
    expect(createInstance).not.toHaveBeenCalled();
    setSound(true);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(createInstance).toHaveBeenCalledTimes(1);
    expect(a.addMirror).toHaveBeenCalled();
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 1, B: 0 });
  });

  it('shows the second patch\'s controls with the sound off, keeps a change, and sends it when the patch runs', async () => {
    const { container, setSound, bs } = setup({ soundOn: false });
    await pickB(container);
    await waitFor(() => expect(container.querySelectorAll('.compare-side-b svg').length).toBeGreaterThan(0));
    setSound(true);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(container.querySelectorAll('.compare-side-b svg').length).toBeGreaterThan(0);
    expect(bs).toHaveLength(1);
    setSound(false);
    await waitFor(() => expect(q(container, '.compare').dataset.status).toBe('waiting'));
    expect(container.querySelectorAll('.compare-side-b svg').length).toBeGreaterThan(0);
  });

  it('chooses the second patch with the sound on, and it runs at once', async () => {
    const { container, createInstance, a, bs } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(createInstance).toHaveBeenCalledWith({ source: 'source', expose: false });
    expect(a.addMirror).toHaveBeenCalledWith(bs[0]);
    expect(q(container, '.compare-side-a .a-params')).not.toBeNull();
    expect(unmounts).toBe(0);
    expect(q(container, '.compare-side-b .compare-side-name').textContent).toBe('Other');
    expect(q(container, '.compare-side-a .compare-side-name').textContent).toBe('Self');
  });

  it('a click on a title hears that patch; the A and B buttons in the titles show which', async () => {
    const { container, bs } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(pressed(container)).toEqual(['A']);
    fireEvent.click(q(container, '.compare-side-b .compare-side-title'));
    expect(pressed(container)).toEqual(['B']);
    expect(q(container, '.compare').dataset.side).toBe('B');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 0, B: 1 });
    fireEvent.click(q(container, '.compare-side-a .compare-side-name'));
    expect(pressed(container)).toEqual(['A']);
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 1, B: 0 });
    fireEvent.click(q(container, '.compare-pick-b'));
    expect(pressed(container)).toEqual(['B']);
    fireEvent.keyDown(document, { code: 'KeyB' });
    expect(pressed(container)).toEqual(['A']);
    expect(bs[0].close).not.toHaveBeenCalled();
  });

  it('selects a side by its title with the sound off too, and the second patch starts on that side', async () => {
    const { container, setSound } = setup({ soundOn: false });
    await pickB(container);
    fireEvent.click(q(container, '.compare-side-b .compare-side-title'));
    expect(pressed(container)).toEqual(['B']);
    setSound(true);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 0, B: 1 });
  });

  it('the Change link right of the B title picks another second patch', async () => {
    const { container, bs, createInstance } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    const change = q(container, '.compare-side-b .compare-change');
    expect(change.textContent).toBe('Change');
    expect(change.previousElementSibling).toBe(q(container, '.compare-side-b .compare-side-name'));
    fireEvent.click(change);
    expect(pressed(container)).toEqual(['A']); // the Change link does not select the side
    await pickB(container, 'Third');
    await waitFor(() => expect(q(container, '.compare-side-b .compare-side-name').textContent).toBe('Third'));
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(bs[0].close).toHaveBeenCalled();
    expect(createInstance).toHaveBeenCalledTimes(2);
  });

  it('the Change link right of the A title opens another patch\'s Compare tab, with the same second patch', async () => {
    const { container, navigate } = setup({ soundOn: false });
    await pickB(container);
    fireEvent.click(q(container, '.compare-side-b .compare-side-title'));
    fireEvent.click(q(container, '.compare-side-a .compare-change'));
    await waitFor(() => expect(q(container, '.compare-side-a [data-seo-name="Third"]')).not.toBeNull());
    fireEvent.click(q(container, '.compare-side-a [data-seo-name="Third"]'));
    expect(navigate).toHaveBeenCalledWith('/patch/Third?cmp=Other&side=b#Compare');
    expect(compareTabPath('X', null)).toBe('/patch/X#Compare');
  });

  it('ignores the shortcut while typing in a field', async () => {
    const { container } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    fireEvent.click(q(container, '.compare-side-b .compare-change'));
    fireEvent.keyDown(q(container, '.compare-side-b .compare-search'), { code: 'KeyB' });
    expect(pressed(container)).toEqual(['A']);
  });

  it('shows why the second patch failed and leaves the first alone', async () => {
    const { container, a, createInstance } = setup();
    await pickB(container, 'Silent');
    await waitFor(() => expect(q(container, '.compare-error')).not.toBeNull());
    expect(q(container, '.compare-error').textContent).toMatch(/Silent has no web build/);
    expect(q(container, '.compare-error').textContent).toMatch(/first patch is still playing/);
    expect(createInstance).not.toHaveBeenCalled();
    expect(a.disconnectFromOutput).not.toHaveBeenCalled();
  });

  it('starts the compare of a shared link once sound is on, on the side it names', async () => {
    const initial = { seoName: 'Other', side: 'B' };
    const { container, createInstance, onChange, setSound } = setup({ soundOn: false, initial });
    expect(q(container, '.compare-pending').textContent).toMatch(/Other/);
    expect(createInstance).not.toHaveBeenCalled();
    setSound(true);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(q(container, '.compare').dataset.side).toBe('B');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 0, B: 1 });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'active', side: 'B' }), expect.anything());
  });

  it('stopping the sound stops the second patch, which stays chosen and runs again with the sound', async () => {
    const { container, setSound, a, bs, createInstance } = setup();
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    a.connectToOutput.mockClear();
    setSound(false);
    expect(q(container, '.compare-active')).toBeNull();
    expect(bs[0].close).toHaveBeenCalled();
    expect(a.connectToOutput).not.toHaveBeenCalled();
    expect(q(container, '.compare-side-b .compare-side-name').textContent).toBe('Other');
    setSound(true);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    expect(createInstance).toHaveBeenCalledTimes(2);
  });

  it('shows the second patch\'s parameters as the same knobs and buttons as the first patch\'s', async () => {
    const s = store();
    const sideA = <PatchParameters parameters={PARAMS} values={{ 0: 50, 1: 50 }} patchIsActive stopAudio={() => {}} />;
    const { container, bs } = setup({ sideA: <Provider store={s}>{sideA}</Provider> });
    await pickB(container);
    await waitFor(() => expect(q(container, '.compare-active')).not.toBeNull());
    const shape = el => [...el.querySelectorAll('*')].map(e => e.tagName + '.' + (e.getAttribute('class') || '') + (e.tagName === 'SPAN' ? ':' + e.textContent : ''));
    const sideOf = side => q(container, '.compare-side-' + side);
    const [, ...restA] = [...sideOf('a').children];
    const [, ...restB] = [...sideOf('b').children];
    const htmlA = restA.filter(e => !e.matches('.compare-picker, .compare-message')).map(e => shape(e)).flat();
    const htmlB = restB.filter(e => !e.matches('.compare-picker, .compare-message')).map(e => shape(e)).flat();
    expect(htmlB.length).toBeGreaterThan(0);
    expect(htmlB).toEqual(htmlA);
    expect(sideOf('b').querySelector('input[type=range]')).toBeNull();
    // the second patch's button reaches only the second patch
    const button = [...sideOf('b').querySelectorAll('div')].find(d => d.style.cursor === 'pointer');
    fireEvent.mouseDown(button);
    expect(bs[0].update).toHaveBeenCalledWith(80, 1);
    fireEvent.mouseUp(button);
    expect(bs[0].update).toHaveBeenCalledWith(80, 0);
  });
});
