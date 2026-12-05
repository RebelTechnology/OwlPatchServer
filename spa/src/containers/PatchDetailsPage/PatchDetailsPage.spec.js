import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import configureStore from 'redux-mock-store';

vi.mock('containers', () => ({
  PatchPreview: ({ detailsState }) => (
    <div id="preview" data-play={String(!!detailsState.showingPlay)} />
  ),
  PatchCode: () => <div id="code" />,
}));
vi.mock('components', () => {
  const Stub = () => <div />;
  return { Tag: Stub, PatchStats: () => <div id="about" />, PatchTileSmall: Stub,
           PatchSoundcloud: Stub, PatchPreviewAudio: Stub, PatchDetailsTile: Stub, RunBadges: Stub, PatchFork: Stub, RelatedPatches: Stub };
});
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return { fetchPatchDetails: a, fetchTags: a, deletePatch: a, compilePatch: a,
           serverUpdatePatch: a, setPatchStarAndSendToSever: a };
});

import PatchDetailsPage from './PatchDetailsPage';
import customHistory from '../../customHistory';

const patch = { _id: '1', seoName: 'foo', name: 'Foo', description: '', instructions: '',
  author: { name: 'a' }, github: [], tags: [] };

let where;
const Where = () => { where = useLocation(); return null; };

const setup = url => {
  const store = configureStore([])({
    patchDetails: { patches: { foo: patch }, isSaving: false },
    currentUser: {},
    tags: { items: [{ name: 't' }] },
  });
  // customHistory navigates through the router; give it one that edits this MemoryRouter's location.
  const container = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[url]}>
        <Routes><Route path="/patch/:patchSeoName" element={<><Where /><PatchDetailsPage /></>} /></Routes>
      </MemoryRouter>
    </Provider>
  );
  return container;
};

const tabs = c => [...c.container.querySelectorAll('ul.tab-nav li')].map(li => li.textContent);
const active = c => c.container.querySelector('ul.tab-nav li.active').textContent;

describe('PatchDetailsPage tabs', () => {
  let navigate;
  beforeEach(() => {
    navigate = vi.fn();
    customHistory.replace = vi.fn(p => navigate('replace', p));
    customHistory.push = vi.fn(p => navigate('push', p));
  });
  afterEach(cleanup);

  it('lists About, Play and Code', () => {
    expect(tabs(setup('/patch/foo'))).toEqual(['About', 'Play', 'Code']);
  });

  it('opens the Play tab for #Play, and the Code tab for #Code', () => {
    const play = setup('/patch/foo#Play');
    expect(active(play)).toBe('Play');
    expect(play.container.querySelector('#preview').dataset.play).toBe('true');
    cleanup();
    const code = setup('/patch/foo#Code');
    expect(active(code)).toBe('Code');
    expect(code.container.querySelector('#code')).not.toBe(null);
  });

  it.each([['#Device', 'Play'], ['#Emulate', 'Play'], ['#Source', 'Code']])(
    'redirects %s to %s, keeping the query string',
    (hash, tab) => {
      const c = setup('/patch/foo?x=1' + hash);
      expect(active(c)).toBe(tab);
      expect(navigate).toHaveBeenCalledWith('replace', '/patch/foo?x=1#' + tab);
    });
});
