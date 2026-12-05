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

// issue72: on the About tab (showLetters) each knob shows its assignment letter where it showed the value; elsewhere it is unchanged.
describe('PatchParameters assignment letters', () => {
  const knobs = (list, showLetters) => {
    const { container } = render(
      <Provider store={configureStore([])({ owlState: {} })}>
        <PatchParameters parameters={list} stopAudio={() => {}} showLetters={showLetters} />
      </Provider>);
    return [...container.querySelectorAll('[class*="parameter-value"]')].map(n => n.textContent);
  };
  const float = ids => ids.map(id => ({ id, name: 'P' + id, io: 'input', type: 'float' }));

  it('shows A for one parameter, A to D for four, and AA for the ninth', () => {
    expect(knobs(float([0]), true)).toEqual(['A']);
    expect(knobs(float([0, 1, 2, 3]), true)).toEqual(['A', 'B', 'C', 'D']);
    expect(knobs(float([0, 1, 2, 3, 4, 5, 6, 7, 8]), true)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'AA']);
  });

  it('shows the letter of the assigned id, not the position', () => {
    expect(knobs(float([2, 5]), true)).toEqual(['C', 'F']);
  });

  it('shows the value, 0, when letters are not asked for (the Play tab is unchanged)', () => {
    expect(knobs(float([0, 1, 2]), undefined)).toEqual(['0', '0', '0']);
    expect(knobs(float([0, 1, 2]), false)).toEqual(['0', '0', '0']);
  });
});
