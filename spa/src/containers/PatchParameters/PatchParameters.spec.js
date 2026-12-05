// @vitest-environment jsdom
// issue58: the parameters show their own names and no extra row of "A IN" / "B IN" labels above the controls.
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import configureStore from 'redux-mock-store';
import { Provider } from 'react-redux';
import PatchParameters from './PatchParameters';

vi.mock('lib/owlCmd', () => ({ setParameter: vi.fn() }));
vi.mock('actions', () => ({ setWebAudioPatchParameter: () => ({ type: 'NOOP' }), setMIDIPatchParameter: () => ({ type: 'NOOP' }) }));
vi.mock('components', () => ({ IconButton: () => null }));

afterEach(cleanup);

const parameters = [
  { id: 0, name: 'Gain', io: 'input', type: 'float' },
  { id: 1, name: 'Level', io: 'output', type: 'float' },
  { id: 5, name: 'Trigger', io: 'input', type: 'bool' },
];

const setup = (editMode = false) => render(
  <Provider store={configureStore([])({ owlState: {} })}>
    <PatchParameters parameters={parameters} editMode={editMode} stopAudio={() => {}} />
  </Provider>
);

describe('PatchParameters labels', () => {
  it('names each parameter and has no IN or OUT label row', () => {
    const { container } = setup();
    const text = container.textContent;
    expect(text).toContain('Gain');
    expect(text).toContain('Level');
    expect(text).toContain('Trigger');
    expect(text).not.toMatch(/\b[A-Z]{1,2} (IN|OUT)\b/);
    expect(container.querySelector('[class*="parameter-io"]')).toBe(null);
  });
});
