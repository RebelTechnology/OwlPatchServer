// @vitest-environment jsdom
// The patch page's Add to rack (issue117): the button queues the patch and opens /rack; the queue is taken once;
// the Rack page adds the queued patch with its search's Add, after the rack kept in the tab (issue115), whose
// devices stay.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import AddToRack, { queueRackAdd, takeRackAdd } from './AddToRack';
import { RackPage, saveRack } from './RackPage';
import { formatRack } from 'vendor/owl-rack/rack-state.js';
import { DEVICES } from 'vendor/owl-rack/devices.js';

vi.mock('../../index', () => ({ dispatch: () => {} }));

const PATCH = { _id: 'b7', name: 'Synthetic Rack Gain', seoName: 'Synthetic_Rack_Gain', jsAvailable: true, parameters: [] };

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('Add to rack', () => {
  const mount = (patch) => {
    const router = createMemoryRouter([
      { path: '/patch/:seo', element: <AddToRack patch={patch} /> },
      { path: '/rack', element: <p id="rack">rack</p> },
    ], { initialEntries: ['/patch/' + patch.seoName] });
    return { router, ...render(<RouterProvider router={router} />) };
  };

  it('queues the patch and opens /rack with no hash', async () => {
    const { container, router, unmount } = mount(PATCH);
    const button = container.querySelector('button.add-to-rack-button');
    expect(button.textContent).toBe('Add to rack');
    expect(button.disabled).toBe(false);
    await act(async () => { fireEvent.click(button); });
    expect(router.state.location.pathname).toBe('/rack');
    expect(router.state.location.hash).toBe('');
    expect(container.querySelector('#rack')).not.toBeNull();
    expect(takeRackAdd()).toEqual({ _id: 'b7', seoName: 'Synthetic_Rack_Gain', name: 'Synthetic Rack Gain' });
    unmount();
  });

  it('is off for a patch with no web build', () => {
    const { container, unmount } = mount({ ...PATCH, jsAvailable: false });
    expect(container.querySelector('button.add-to-rack-button').disabled).toBe(true);
    expect(container.querySelector('.add-to-rack .note').textContent).toMatch(/No web build/);
    unmount();
  });

  it('is taken once', () => {
    expect(takeRackAdd()).toBeNull();
    queueRackAdd(PATCH);
    expect(takeRackAdd().seoName).toBe('Synthetic_Rack_Gain');
    expect(takeRackAdd()).toBeNull();
  });
});

describe('the Rack page with a queued patch', () => {
  const mountRack = () => {
    const router = createMemoryRouter([{ path: '/rack', element: <RackPage patches={{ items: [], isFetching: false }} currentUser={{}} fetchPatches={() => {}} /> }],
      { initialEntries: ['/rack'] });
    return render(<RouterProvider router={router} />);
  };

  it('adds it with the search Add, after opening the kept rack', async () => {
    window.history.replaceState(null, '', '/rack');
    // the kept rack: an LFO, which must still be there when the patch is added
    const kept = { devices: [], players: [], speaker: true, lfos: [{ shape: 'sine', hz: 1 }], cables: [] };
    saveRack(formatRack(kept, DEVICES));
    queueRackAdd(PATCH);
    const seen = [];
    const add = vi.spyOn(RackPage.prototype, 'addPatch').mockImplementation(function (p) {
      seen.push({ patch: p, lfos: this.rack.state().lfos.length });
      return Promise.resolve({ text: 'Added on the Witch' });
    });
    const { container, unmount } = mountRack();
    await waitFor(() => expect(container.querySelector('.rack-add-note')).not.toBeNull());
    await waitFor(() => expect(container.querySelector('.rack-add-note').textContent).toBe('Synthetic Rack Gain: Added on the Witch.'));
    expect(add).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ patch: { _id: 'b7', seoName: 'Synthetic_Rack_Gain', name: 'Synthetic Rack Gain' }, lfos: 1 }]);
    expect(takeRackAdd()).toBeNull();
    unmount();

    // a second visit (a reload) adds nothing
    const again = mountRack();
    await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBeGreaterThan(0));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(add).toHaveBeenCalledTimes(1);
    expect(again.container.querySelector('.rack-add-note')).toBeNull();
    again.unmount();
    window.history.replaceState(null, '', '/');
  });

  it('describes it from the library and adds it on its default device', async () => {
    window.history.replaceState(null, '', '/rack');
    queueRackAdd(PATCH);
    let answer;
    const answered = new Promise((r) => { answer = r; });
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      // the details wait until the test has put its stand-in for the rack's add in place
      if (/\/patch\/\?seoName=/.test(url)) { await answered; return { ok: true, status: 200, json: async () => ({ success: true, result: PATCH }) }; }
      return { ok: false, status: 404, json: async () => null, text: async () => '' };
    }));
    const device = vi.fn(() => Promise.resolve());
    const { container, unmount } = mountRack();
    await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(2));
    // the rack's add, as the search's Add calls it (the component's own add is the rack-browser's to check)
    window.owlRack.addDevice = device;
    answer();
    await waitFor(() => expect(device).toHaveBeenCalled());
    expect(device.mock.calls[0][0]).toEqual({ device: 'Witch', patch: { library: 'b7', seoName: 'Synthetic_Rack_Gain' } });
    await waitFor(() => expect(container.querySelector('.rack-add-note').textContent).toBe('Synthetic Rack Gain: Added on the Witch.'));
    unmount();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });
});
