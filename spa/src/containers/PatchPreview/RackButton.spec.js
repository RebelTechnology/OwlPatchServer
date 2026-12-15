import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import RackButton from './RackButton';
import PlayButtons from './PlayButtons';
import { takeRackAdd } from '../RackPage/AddToRack';

const patch = { _id: 'p1', seoName: 'Foo', name: 'Foo', jsAvailable: true };

const setup = p => render(
  <MemoryRouter initialEntries={['/patch/Foo']}>
    <Routes>
      <Route path="/patch/:seo" element={<RackButton patch={p} />} />
      <Route path="/rack" element={<div className="rack-page" />} />
    </Routes>
  </MemoryRouter>
);

describe('RackButton', () => {
  beforeEach(() => { window.sessionStorage.clear(); takeRackAdd(); });
  afterEach(cleanup);

  it('adds the patch to the rack and opens the Rack page', () => {
    const c = setup(patch);
    fireEvent.click(c.container.querySelector('button.rack-button'));
    expect(c.container.querySelector('.rack-page')).toBeTruthy();
    expect(takeRackAdd()).toEqual({ _id: 'p1', seoName: 'Foo', name: 'Foo' });
  });

  it('is off, and adds nothing, for a patch with no web build', () => {
    const c = setup({ ...patch, jsAvailable: false });
    const b = c.container.querySelector('button.rack-button');
    expect(b.disabled).toBe(true);
    fireEvent.click(b);
    expect(takeRackAdd()).toBe(null);
  });

  it('is labelled RACK and stands between RECORD and SHARE in the button row', () => {
    const c = render(
      <MemoryRouter>
        <PlayButtons>
          <button className="record">RECORD</button>
          <RackButton patch={patch} />
          <button className="share-button">SHARE</button>
        </PlayButtons>
      </MemoryRouter>
    );
    const labels = [...c.container.querySelectorAll('.play-buttons > button')].map(b => b.textContent.trim());
    expect(labels.slice(-3)).toEqual(['RECORD', 'RACK', 'SHARE']);
  });
});
