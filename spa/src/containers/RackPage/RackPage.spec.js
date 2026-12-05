// @vitest-environment jsdom
// The Rack sub-page (G6): its route and nav link come right after Device; /rack mounts the rack component
// with the library catalogue, the search lists library patches with Add, unmounting destroys the rack, and the
// rack is kept for the next visit to /rack (issue115).
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { createMemoryRouter, createBrowserRouter, RouterProvider, MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import routes from '../../routes';
import { RackPage, savedRack, saveRack } from './RackPage';
import NavBar from '../NavBar/NavBar';
import { formatRack } from 'vendor/owl-rack/rack-state.js';
import { DEVICES } from 'vendor/owl-rack/devices.js';

// a row with only the speaker: the link test's rack, distinct from the page's new one (the player and the speaker)
const EMPTY_ROW = { devices: [], players: [], speaker: true, lfos: [], cables: [] };

// Some actions import `dispatch` from src/index.js, which renders the whole app; not wanted here.
vi.mock('../../index', () => ({ dispatch: () => {} }));

const patches = {
  isFetching: false,
  items: [
    { _id: 'a1', name: 'Synthetic Rack Gain', seoName: 'Synthetic_Rack_Gain', published: true, author: { name: 'Synthetic Author Two' }, tags: ['Rack'] },
    { _id: 'a2', name: 'Synthetic Faust Tremolo', seoName: 'Synthetic_Faust_Tremolo', published: true, author: { name: 'Synthetic Author One' }, tags: [] },
    { _id: 'a3', name: 'Synthetic Private Draft', seoName: 'Synthetic_Private_Draft', published: false, author: { name: 'Synthetic Author One' }, tags: [] },
  ],
};

describe('the Rack route', () => {
  it('follows Device among the app routes', () => {
    const paths = routes[0].children.map((r) => r.path);
    expect(paths.indexOf('rack')).toBe(paths.indexOf('device') + 1);
  });

  it('has its nav link right after Device', () => {
    const store = configureStore([])({ currentUser: { loggedIn: false } });
    const { container } = render(
      <Provider store={store}><MemoryRouter><NavBar location={{ pathname: '/rack' }} /></MemoryRouter></Provider>);
    const links = [...container.querySelectorAll('#secondary-nav-bar-content a')].map((a) => a.getAttribute('href'));
    expect(links.indexOf('/rack')).toBe(links.indexOf('/device') + 1);
  });
});

describe('the Rack page', () => {
  const mount = (props = {}) => {
    const router = createMemoryRouter([{ path: '/rack', element: <RackPage patches={patches} currentUser={{}} fetchPatches={() => {}} {...props} /> }],
      { initialEntries: ['/rack'] });
    return render(<RouterProvider router={router} />);
  };

  it('renders the page and the rack component', () => {
    const { container, unmount } = mount();
    // the library's tile (DevicePageTile, issue120) holds the title and the intro
    expect(container.querySelector('#rack-page .rack-title-tile h2').textContent).toBe('Rack');
    expect(container.querySelector('#rack-page .rack-title-tile .rack-intro')).not.toBeNull();
    // the component's own parts, drawn in the page's host
    expect(container.querySelector('.rack-host [data-part="rack"]')).not.toBeNull();
    expect(container.querySelector('.rack-host [data-part="play"]')).not.toBeNull();
    unmount();
  });

  it('searches the published patches and offers Add', () => {
    const { container, unmount } = mount();
    const input = container.querySelector('.rack-search input');
    act(() => { fireEvent.change(input, { target: { value: 'synthetic' } }); });
    const rows = [...container.querySelectorAll('ul.rack-results li')];
    expect(rows.map((li) => li.dataset.seoName)).toEqual(['Synthetic_Faust_Tremolo', 'Synthetic_Rack_Gain']);
    expect(rows.every((li) => li.querySelector('button').textContent === 'Add')).toBe(true);
    unmount();
  });

  it('keeps the rack when the page is left for another route and opened again (issue115)', async () => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/rack');
    const page = <RackPage patches={patches} currentUser={{}} fetchPatches={() => {}} />;
    // the browser router, as the app's: leaving /rack for /patches drops the hash, as a click on a nav link does
    const router = createBrowserRouter([{ path: '/rack', element: page }, { path: '/patches', element: <p id="list">list</p> }]);
    const { container, unmount } = render(<RouterProvider router={router} />);
    const loaded = (n) => waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(n));
    await loaded(2); // the player patched to the speaker
    await act(async () => { await window.owlRack.addModule('lfo'); });
    await loaded(3);
    const before = window.owlRack.state();
    expect(before.cables.length).toBe(2);
    expect(before.lfos.length).toBe(1);

    await act(async () => { await router.navigate('/patches'); });
    expect(container.querySelector('#list')).not.toBeNull();
    expect(window.owlRack).toBeUndefined();
    expect(window.location.hash).toBe('');
    expect(savedRack()).toBe(formatRack(before, DEVICES));

    await act(async () => { await router.navigate('/rack'); });
    await loaded(3);
    expect(window.owlRack.state()).toEqual(before);
    expect(window.location.hash.slice(1)).toBe(formatRack(before, DEVICES));
    unmount();
  });

  it('opens the link in the address, not the kept rack', async () => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/rack');
    const lfo = { ...EMPTY_ROW, lfos: [{ shape: 'sine', hz: 1 }] };
    saveRack(formatRack(lfo, DEVICES));
    window.history.replaceState(null, '', '/rack#' + formatRack(EMPTY_ROW, DEVICES));
    const { unmount } = mount();
    await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(1));
    expect(window.owlRack.state().lfos).toEqual([]);
    unmount();
    window.history.replaceState(null, '', '/');
  });

  it('keeps nothing when left before its first load is done', () => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    const { unmount } = mount();
    unmount();
    expect(savedRack()).toBe('');
  });

  it('destroys the rack on unmount', () => {
    const { container, unmount } = mount();
    expect(container.querySelector('.rack-host').children.length).toBeGreaterThan(0);
    const host = container.querySelector('.rack-host');
    unmount();
    expect(host.children.length).toBe(0);
  });
});
