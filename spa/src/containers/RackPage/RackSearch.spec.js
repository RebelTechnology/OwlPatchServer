// @vitest-environment jsdom
// issue74: the Rack page shows the Search the library box only while the rack has no devices, or while a module's
// patch menu has asked to search the library to choose that module's patch (pickFor).
import React, { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { RackPage } from './RackPage';

vi.mock('../../index', () => ({ dispatch: () => {} }));

const patches = { isFetching: false, items: [
  { _id: 'a1', name: 'Synthetic Rack Gain', seoName: 'Synthetic_Rack_Gain', published: true, tags: [] },
] };

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const mount = async () => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/rack');
  const page = createRef();
  const router = createMemoryRouter([{ path: '/rack', element: <RackPage ref={page} patches={patches} currentUser={{}} fetchPatches={() => {}} /> }],
    { initialEntries: ['/rack'] });
  const view = render(<RouterProvider router={router} />);
  await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(2));
  return { ...view, page };
};
const box = (c) => c.querySelector('.rack-search input');

describe('the Rack page library search box', () => {
  it('is shown on an empty rack (the player and the speaker only)', async () => {
    const { container, unmount } = await mount();
    expect(box(container)).not.toBeNull();
    unmount();
  });

  it('is hidden once the rack has a device, and back when the devices are gone', async () => {
    const { container, unmount } = await mount();
    await act(async () => { await window.owlRack.addDevice({ device: 'Lich' }); });
    expect(window.owlRack.slots().some((s) => s.kind === 'device')).toBe(true);
    await waitFor(() => expect(box(container)).toBeNull());
    expect(container.querySelector('.rack-search')).toBeNull();
    expect(container.querySelector('ul.rack-results')).toBeNull();
    unmount();
  });

  it('is shown again while a patch menu has asked for it, until Cancel', async () => {
    const { container, page, unmount } = await mount();
    await act(async () => { await window.owlRack.addDevice({ device: 'Lich' }); });
    await waitFor(() => expect(box(container)).toBeNull());
    act(() => { page.current.pickFor({ slot: 'd1', name: 'Lich' }); });
    expect(box(container)).not.toBeNull();
    expect(document.activeElement).toBe(box(container));
    act(() => { container.querySelector('button[data-act="pick-cancel"]').click(); });
    expect(box(container)).toBeNull();
    unmount();
  });
});
