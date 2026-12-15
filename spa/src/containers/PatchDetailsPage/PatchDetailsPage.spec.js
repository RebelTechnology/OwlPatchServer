import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import configureStore from 'redux-mock-store';

vi.mock('containers', () => ({
  PatchPreview: ({ detailsState }) => (
    <div id="preview" data-play={String(!!detailsState.showingPlay)} data-compare={String(!!detailsState.showingCompare)} />
  ),
  PatchCode: () => <div id="code" />,
  OwlControl: ({ buttonsOnly, loadButton, storeButton }) => <span id="device-buttons" data-only={String(!!buttonsOnly)} data-load={String(!!loadButton)} data-store={String(!!storeButton)} />,
}));
vi.mock('components', () => {
  const Stub = () => <div />;
  return { Tag: Stub, PatchStats: () => <div id="about" />, PatchTileSmall: ({ deviceButtons }) => <div id="tile">{deviceButtons}</div>,
           PatchSoundcloud: Stub, PatchPreviewAudio: Stub, PatchDetailsTile: ({ title, text, style }) => <div className="details-tile" data-title={title} data-text={text} data-background={style && style.background} />, RunBadges: Stub, PatchFork: ({ showButton }) => <div id="fork" data-button={String(!!showButton)} />, RelatedPatches: Stub };
});
vi.mock('actions', () => {
  const a = () => ({ type: 'NOOP' });
  return { fetchPatchDetails: a, fetchTags: a, deletePatch: a, compilePatch: a,
           serverUpdatePatch: a, setPatchStarAndSendToSever: a };
});

import PatchDetailsPage from './PatchDetailsPage';
import customHistory from '../../customHistory';
import { TILE_BACKGROUND } from '../../lib/tileColours';

const patch = { _id: '1', seoName: 'foo', name: 'Foo', description: '', instructions: '',
  author: { name: 'a' }, github: [], tags: [] };

let where;
const Where = () => { where = useLocation(); return null; };

const setup = (url, shown = patch) => {
  const store = configureStore([])({
    patchDetails: { patches: { foo: shown }, isSaving: false },
    currentUser: {},
    tags: { items: [{ name: 't' }] },
  });
  // customHistory navigates through the router; give it one that edits this MemoryRouter's location.
  const container = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/patch/:patchSeoName" element={<><Where /><PatchDetailsPage /></>} />
          <Route path="/rack" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  return container;
};

const tabs = c => [...c.container.querySelectorAll('ul.tab-nav li')].map(li => li.textContent);
const active = c => c.container.querySelector('ul.tab-nav li.active').textContent;

describe('PatchDetailsPage GitHub link', () => {
  afterEach(cleanup);

  it('links the patch GitHub page, only when the patch has one', () => {
    const set = setup('/patch/foo', { ...patch, githubUrl: 'https://github.com/alice/delay' });
    const a = set.container.querySelector('#patch-github a');
    expect(a.getAttribute('href')).toBe('https://github.com/alice/delay');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
    cleanup();
    expect(setup('/patch/foo').container.querySelector('#patch-github')).toBe(null);
  });

  it('never links a value that is not https on github.com', () => {
    for (const githubUrl of [ 'javascript:alert(1)', 'http://github.com/a', 'https://evilgithub.com/a', 'https://github.com@evil.org/a' ]) {
      const c = setup('/patch/foo', { ...patch, githubUrl });
      expect(c.container.querySelector('#patch-github'), githubUrl).toBe(null);
      cleanup();
    }
  });
});

describe('PatchDetailsPage tabs', () => {
  let navigate;
  beforeEach(() => {
    navigate = vi.fn();
    customHistory.replace = vi.fn(p => navigate('replace', p));
    customHistory.push = vi.fn(p => navigate('push', p));
  });
  afterEach(cleanup);

  it('lists About, Play, Compare and Code', () => {
    expect(tabs(setup('/patch/foo'))).toEqual(['About', 'Play', 'Compare', 'Code']);
  });

  it('opens the Compare tab for #Compare, and only that tab', () => {
    const c = setup('/patch/foo#Compare');
    expect(active(c)).toBe('Compare');
    expect(c.container.querySelector('#preview').dataset.compare).toBe('true');
    expect(c.container.querySelector('#preview').dataset.play).toBe('false');
  });

  it('opens the Compare tab for an old link to #Play that carries a compare, keeping the query string', () => {
    const c = setup('/patch/foo?p0=10&cmp=Other&side=b#Play');
    expect(active(c)).toBe('Compare');
    expect(navigate).toHaveBeenCalledWith('replace', '/patch/foo?p0=10&cmp=Other&side=b#Compare');
  });

  it('keeps #Play on the Play tab when the link has no compare', () => {
    expect(active(setup('/patch/foo?p0=10#Play'))).toBe('Play');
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

describe('PatchDetailsPage Add to rack', () => {
  afterEach(cleanup);
  const has = c => !!c.container.querySelector('button.add-to-rack-button');

  it('shows Add to rack on the About tab and not on the Play tab', () => {
    expect(has(setup('/patch/foo'))).toBe(true);
    cleanup();
    expect(has(setup('/patch/foo#Play'))).toBe(false);
  });

  it('opens the rack with the patch', async () => {
    const c = setup('/patch/foo', { ...patch, jsAvailable: true });
    const { fireEvent, act } = await import('@testing-library/react');
    await act(async () => { fireEvent.click(c.container.querySelector('button.add-to-rack-button')); });
    expect(where.pathname).toBe('/rack');
    const { takeRackAdd } = await import('../RackPage/AddToRack');
    expect(takeRackAdd()).toEqual({ _id: '1', seoName: 'foo', name: 'Foo' });
  });
});

describe('PatchDetailsPage FORK button', () => {
  afterEach(cleanup);
  // Not in the header on any tab: the Code tab's button row has it (PatchCode).
  it.each([['', 'false'], ['#Play', 'false'], ['#Compare', 'false'], ['#Code', 'false']])(
    'on %s the Fork button is shown: %s', (hash, shown) => {
      expect(setup('/patch/foo' + hash).container.querySelector('#fork').dataset.button).toBe(shown);
    });
});

// Load and Store sit beside the star in the header, on every tab.
describe('PatchDetailsPage Load and Store in the header', () => {
  afterEach(cleanup);
  it.each(['', '#Play', '#Compare', '#Code'])('are in the header on %s', hash => {
    const b = setup('/patch/foo' + hash).container.querySelector('#tile #device-buttons');
    expect(b).not.toBeNull();
    expect([b.dataset.only, b.dataset.load, b.dataset.store]).toEqual(['true', 'true', 'true']);
  });
});

describe('PatchDetailsPage Instructions box (109)', () => {
  afterEach(cleanup);
  const box = c => c.container.querySelector('.details-tile[data-title="Instructions"]');

  it('shows the instructions when there are some', () => {
    const c = setup('/patch/foo', { ...patch, instructions: 'Turn it', description: 'About it' });
    expect(box(c).dataset.text).toBe('Turn it');
  });

  it('shows the description in the box when the instructions are empty (Buchla288Delay)', () => {
    const c = setup('/patch/foo', { ...patch, name: 'Buchla288Delay', instructions: '', description: 'Time global at Input A, Feedback on from right out' });
    expect(box(c).dataset.text).toBe('Time global at Input A, Feedback on from right out');
    cleanup();
    const blank = setup('/patch/foo', { ...patch, instructions: '  ', description: 'Use it' });
    expect(box(blank).dataset.text).toBe('Use it');
  });

  it('shows no box when there is neither instructions nor description, and the box uses the shared tile colour', () => {
    expect(box(setup('/patch/foo'))).toBe(null);
    cleanup();
    expect(box(setup('/patch/foo', { ...patch, instructions: 'x' })).dataset.background).toBe(TILE_BACKGROUND);
  });
});
