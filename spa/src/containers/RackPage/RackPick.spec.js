// @vitest-environment jsdom
// The Rack page's pick mode (owl-gen-patches D214, issue114; this spec issue121): a slot's patch menu entry
// "Search the library…" (the rack's pickPatch option, RackPage.pickFor) shows a banner naming the slot and a
// "Load on the <slot>" button on each search result; Cancel leaves the mode; Load on the slot loads the result's
// patch on that slot in place (rack.setPatch, no device added) and leaves the mode once it has loaded. The rack is
// the real component with its setPatch and addDevice replaced (as AddToRack.spec.js does), the library's details
// a stubbed fetch.
import React, { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { RackPage } from './RackPage';

vi.mock('../../index', () => ({ dispatch: () => {} }));

const patches = {
  isFetching: false,
  items: [
    { _id: 'a1', name: 'Synthetic Rack Gain', seoName: 'Synthetic_Rack_Gain', published: true, author: { name: 'Synthetic Author Two' }, tags: [] },
    { _id: 'a2', name: 'Synthetic Faust Tremolo', seoName: 'Synthetic_Faust_Tremolo', published: true, author: { name: 'Synthetic Author One' }, tags: [] },
  ],
};
const TARGET = { slot: 'd1', name: 'Witch' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the Rack page pick mode', () => {
  const mount = async () => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/rack');
    // the library's details: each patch has a web build
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const m = /\/patch\/\?seoName=([^&]+)/.exec(url);
      const p = m && patches.items.find((x) => x.seoName === decodeURIComponent(m[1]));
      if (p) return { ok: true, status: 200, json: async () => ({ success: true, result: { ...p, jsAvailable: true, parameters: [] } }) };
      return { ok: false, status: 404, json: async () => null, text: async () => '' };
    }));
    const page = createRef();
    const router = createMemoryRouter([{ path: '/rack', element: <RackPage ref={page} patches={patches} currentUser={{}} fetchPatches={() => {}} /> }],
      { initialEntries: ['/rack'] });
    const view = render(<RouterProvider router={router} />);
    await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(2)); // the player and the speaker
    // the rack's own patch change and add are the rack-browser's to check
    const setPatch = vi.fn(() => Promise.resolve(true));
    const addDevice = vi.fn(() => Promise.resolve());
    window.owlRack.setPatch = setPatch;
    window.owlRack.addDevice = addDevice;
    act(() => { fireEvent.change(view.container.querySelector('.rack-search input'), { target: { value: 'synthetic' } }); });
    return { ...view, page, setPatch, addDevice };
  };
  const banner = (c) => c.querySelector('p.rack-pick');
  const rows = (c) => [...c.querySelectorAll('ul.rack-results li')];
  const loadButton = (li) => li.querySelector('button[data-act="load"]');
  // the result's outcome: the note after its buttons (the author's note comes before them)
  const status = (li) => { const n = li.querySelector('button ~ span.note'); return n ? n.textContent : null; };
  const addButton = (li) => [...li.querySelectorAll('button')].find((b) => b.textContent === 'Add');

  it('is off until a slot asks for the search', async () => {
    const { container, unmount } = await mount();
    expect(banner(container)).toBeNull();
    expect(rows(container).length).toBe(2);
    expect(rows(container).every((li) => loadButton(li) === null && addButton(li))).toBe(true);
    unmount();
  });

  it('shows the banner naming the slot and Load on the slot on each result (pickFor)', async () => {
    const { container, page, unmount } = await mount();
    act(() => { page.current.pickFor(TARGET); });
    const b = banner(container);
    expect(b).not.toBeNull();
    expect(b.dataset.pickSlot).toBe('d1');
    expect(b.textContent).toMatch(/Choosing a patch for the Witch/);
    expect(b.querySelector('button[data-act="pick-cancel"]').textContent).toBe('Cancel');
    expect(rows(container).map((li) => loadButton(li) && loadButton(li).textContent))
      .toEqual(['Load on the Witch', 'Load on the Witch']);
    // the search box takes the focus, for the search that follows
    expect(document.activeElement).toBe(container.querySelector('.rack-search input'));
    unmount();
  });

  it('leaves the mode on Cancel: no banner, no Load on, the Add buttons kept', async () => {
    const { container, page, setPatch, unmount } = await mount();
    act(() => { page.current.pickFor(TARGET); });
    act(() => { fireEvent.click(banner(container).querySelector('button[data-act="pick-cancel"]')); });
    expect(banner(container)).toBeNull();
    expect(rows(container).length).toBe(2);
    expect(rows(container).every((li) => loadButton(li) === null && addButton(li) && !addButton(li).disabled)).toBe(true);
    expect(setPatch).not.toHaveBeenCalled();
    unmount();
  });

  it('loads the result on the slot in place, then leaves the mode', async () => {
    const { container, page, setPatch, addDevice, unmount } = await mount();
    act(() => { page.current.pickFor(TARGET); });
    const li = rows(container).find((x) => x.dataset.seoName === 'Synthetic_Rack_Gain');
    await act(async () => { fireEvent.click(loadButton(li)); });
    await waitFor(() => expect(banner(container)).toBeNull());
    expect(setPatch).toHaveBeenCalledTimes(1);
    expect(setPatch.mock.calls[0]).toEqual(['d1', { library: 'a1', seoName: 'Synthetic_Rack_Gain' }]);
    expect(addDevice).not.toHaveBeenCalled();
    expect(window.owlRack.slots().length).toBe(2);
    expect(status(li)).toBe('Loaded on the Witch');
    expect(rows(container).every((x) => loadButton(x) === null && addButton(x))).toBe(true);
    unmount();
  });

  it('stays in the mode while the load is pending, and when the rack refuses it', async () => {
    const { container, page, setPatch, unmount } = await mount();
    let finish;
    setPatch.mockImplementation(() => new Promise((r) => { finish = r; }));
    act(() => { page.current.pickFor(TARGET); });
    const li = rows(container).find((x) => x.dataset.seoName === 'Synthetic_Faust_Tremolo');
    await act(async () => { fireEvent.click(loadButton(li)); });
    await waitFor(() => expect(setPatch).toHaveBeenCalledTimes(1));
    expect(banner(container)).not.toBeNull();
    expect(loadButton(li).disabled).toBe(true);
    await act(async () => { finish(false); });
    await waitFor(() => expect(status(li)).toBe('Refused on the Witch'));
    expect(banner(container)).not.toBeNull();
    expect(banner(container).dataset.pickSlot).toBe('d1');
    unmount();
  });
});
