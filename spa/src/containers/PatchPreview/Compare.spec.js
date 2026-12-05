import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import Compare from './Compare';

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

const res = (status, body, text) => Promise.resolve({ status, ok: status < 400, json: () => Promise.resolve(body), text: () => Promise.resolve(text) });
const listBody = { result: [{ name: 'Other', seoName: 'Other' }, { name: 'Self', seoName: 'Self' }, { name: 'Silent', seoName: 'Silent' }] };
const request = path => {
  if (path === '/patches') return res(200, listBody);
  if (path.includes('seoName=Other')) return res(200, { result: { _id: 'b1', name: 'Other', jsAvailable: true, outputs: 2, parameters: [{ id: 0, name: 'Level', io: 'input', type: 'float' }] } });
  if (path.includes('seoName=Silent')) return res(200, { result: { _id: 'b2', name: 'Silent', jsAvailable: false } });
  if (path.startsWith('/builds/')) return res(200, null, 'source');
  return res(404, {});
};

const patch = { _id: 'a', seoName: 'Self', name: 'Self', outputs: 2 };

// Stands in for PatchParameters, which stops the sound when it unmounts.
let unmounts = 0;
class SideA extends React.Component {
  componentWillUnmount() { unmounts++; }
  render() { return <div className="a-params" />; }
}

const setup = (props = {}) => {
  const a = fakeInstance('a');
  const b = fakeInstance('b');
  const createInstance = vi.fn(() => b);
  const onChange = vi.fn();
  const utils = render(<Compare instance={a} patch={patch} soundOn sideA={<SideA />}
    request={request} createInstance={createInstance} onChange={onChange} {...props} />);
  return { a, b, createInstance, onChange, ...utils };
};

afterEach(() => { cleanup(); unmounts = 0; delete globalThis.__owlCompare; });

describe('Compare', () => {
  it('is not offered until sound is on', () => {
    const { container } = setup({ soundOn: false });
    expect(container.querySelector('.compare-search')).toBeNull();
    expect(container.textContent).toMatch(/Turn SOUND on to compare/);
    expect(container.querySelector('.a-params')).not.toBeNull();
    expect(unmounts).toBe(0);
  });

  it('lists other patches, loads one, switches sides and leaves', async () => {
    const { container, a, b, createInstance } = setup();
    await waitFor(() => expect(container.querySelectorAll('.compare-result').length).toBe(2)); // not Self
    fireEvent.click(container.querySelector('[data-seo-name="Other"]'));
    await waitFor(() => expect(container.querySelector('.compare-active')).not.toBeNull());
    expect(createInstance).toHaveBeenCalledWith({ source: 'source', expose: false });
    expect(a.addMirror).toHaveBeenCalledWith(b);
    expect(container.querySelector('.compare-side-a .a-params')).not.toBeNull();
    expect(unmounts).toBe(0); // the first patch's controls were not remounted
    expect(container.querySelector('.compare-side-b').textContent).toMatch(/Other/);
    expect(container.querySelector('.compare-side-a .compare-indicator').textContent).toBe('Heard');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 1, B: 0 });

    fireEvent.click(container.querySelector('.compare-pick-b'));
    expect(container.querySelector('.compare-active').dataset.side).toBe('B');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 0, B: 1 });
    expect(container.querySelector('.compare-side-b .compare-indicator').textContent).toBe('Heard');
    expect(b.close).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { code: 'KeyB' });
    expect(container.querySelector('.compare-active').dataset.side).toBe('A');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 1, B: 0 });

    // the second patch's own control reaches only the second patch
    fireEvent.change(container.querySelector('.compare-side-b input[type=range]'), { target: { value: '80' } });
    expect(b.update).toHaveBeenCalledWith(0, 0.8);
    expect(a.update).not.toHaveBeenCalled();

    a.connectToOutput.mockClear();
    fireEvent.click(container.querySelector('.compare-leave'));
    expect(container.querySelector('.compare-active')).toBeNull();
    expect(b.close).toHaveBeenCalled();
    expect(a.connectToOutput).toHaveBeenCalledWith({ outputs: 2 });
    expect(container.querySelector('.a-params')).not.toBeNull();
    expect(unmounts).toBe(0);
  });

  it('ignores the shortcut while typing in a field', async () => {
    const { container } = setup();
    await waitFor(() => container.querySelector('.compare-result'));
    fireEvent.click(container.querySelector('[data-seo-name="Other"]'));
    await waitFor(() => expect(container.querySelector('.compare-active')).not.toBeNull());
    const input = container.querySelector('.compare-side-b input');
    fireEvent.keyDown(input, { code: 'KeyB' });
    expect(container.querySelector('.compare-active').dataset.side).toBe('A');
  });

  it('shows why the second patch failed and leaves the first alone', async () => {
    const { container, a, createInstance } = setup();
    await waitFor(() => container.querySelector('.compare-result'));
    fireEvent.click(container.querySelector('[data-seo-name="Silent"]'));
    await waitFor(() => expect(container.querySelector('.compare-error')).not.toBeNull());
    expect(container.querySelector('.compare-error').textContent).toMatch(/Silent has no web build/);
    expect(container.querySelector('.compare-error').textContent).toMatch(/first patch is still playing/);
    expect(createInstance).not.toHaveBeenCalled();
    expect(a.disconnectFromOutput).not.toHaveBeenCalled();
  });

  it('starts the compare of a shared link once sound is on, on the side it names', async () => {
    const initial = { seoName: 'Other', side: 'B' };
    const { container, rerender, a, createInstance, onChange } = setup({ soundOn: false, initial });
    expect(container.querySelector('.compare-pending').textContent).toMatch(/Other/);
    expect(createInstance).not.toHaveBeenCalled();
    rerender(<Compare instance={a} patch={patch} soundOn initial={initial} sideA={<SideA />}
      request={request} createInstance={createInstance} onChange={onChange} />);
    await waitFor(() => expect(container.querySelector('.compare-active')).not.toBeNull());
    expect(container.querySelector('.compare-active').dataset.side).toBe('B');
    expect(globalThis.__owlCompare.gains()).toEqual({ A: 0, B: 1 });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'active', side: 'B' }));
  });

  it('ends when the sound is stopped', async () => {
    const { container, rerender, a, b, createInstance, onChange } = setup();
    await waitFor(() => container.querySelector('.compare-result'));
    fireEvent.click(container.querySelector('[data-seo-name="Other"]'));
    await waitFor(() => expect(container.querySelector('.compare-active')).not.toBeNull());
    a.connectToOutput.mockClear();
    rerender(<Compare instance={a} patch={patch} soundOn={false} sideA={<SideA />}
      request={request} createInstance={createInstance} onChange={onChange} />);
    expect(container.querySelector('.compare-active')).toBeNull();
    expect(b.close).toHaveBeenCalled();
    expect(a.connectToOutput).not.toHaveBeenCalled();
  });
});
