// @vitest-environment jsdom
// The Rack page with real devices (the rack component with a stub audio context, the library's details and builds a
// stubbed fetch from the synthetic fixtures): a patch added with the search's Add or queued by the RACK button or Add to
// rack lands on an OWL Modular; the instructions are collapsed on load and open on request; below the rack every
// patch has its own section, with its parameter assignments on its device and a link to its patch page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useNavigate } from 'react-router-dom';
import { RackPage } from './RackPage';
import RackButton from '../PatchPreview/RackButton';
import AddToRack from './AddToRack';

vi.mock('../../index', () => ({ dispatch: () => {} }));

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(here, '../../../../test/fixtures/synthetic/api', name), 'utf8')).result;
const GAIN = fixture('patch-synthetic_rack_gain.json');
const BUTTON = fixture('patch-synthetic_rack_button.json');
const PATCHES = { isFetching: false, items: [GAIN, BUTTON] };

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/rack');
  vi.stubGlobal('AudioContext', class {
    constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = { addModule: async () => {} }; }
    async resume() {} async suspend() {} async close() { this.state = 'closed'; }
  });
  vi.stubGlobal('AudioWorkletNode', class {
    constructor() { this.port = { postMessage() {}, onmessage: null }; }
    connect() {} disconnect() {}
  });
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const m = /\/patch\/\?seoName=([^&]+)/.exec(url);
    const p = m && PATCHES.items.find((x) => x.seoName === decodeURIComponent(m[1]));
    if (p) return { ok: true, status: 200, json: async () => ({ success: true, result: p }) };
    if (/\/builds\//.test(url)) return { ok: true, status: 200, text: async () => '/* build */' };
    return { ok: false, status: 404, json: async () => null, text: async () => '' };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const page = () => <RackPage patches={PATCHES} currentUser={{}} fetchPatches={() => {}} />;
const mountRack = async () => {
  const router = createMemoryRouter([{ path: '/rack', element: page() }, { path: '/patch/:seo', element: <p id="patch-page">patch</p> }],
    { initialEntries: ['/rack'] });
  const view = render(<RouterProvider router={router} />);
  await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBe(2));
  return { router, ...view };
};
const devices = () => window.owlRack.slots().filter((s) => s.kind === 'device').map((s) => s.device);
const add = async (container, seoName) => {
  const li = container.querySelector(`ul.rack-results li[data-seo-name="${seoName}"]`);
  await act(async () => { fireEvent.click(li.querySelector('button')); });
};

describe('the Rack page instructions', () => {
  it('are collapsed on load and open on request', async () => {
    const { container, unmount } = await mountRack();
    const intro = container.querySelector('#rack-intro'), toggle = container.querySelector('.rack-intro-toggle');
    expect(intro.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toBe('Show instructions');
    fireEvent.click(toggle);
    expect(intro.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(intro.textContent).toMatch(/Several OWL devices in a row/);
    fireEvent.click(toggle);
    expect(intro.hidden).toBe(true);
    unmount();
  });
});

describe('a patch added to the rack', () => {
  it('lands on an OWL Modular with the search Add', async () => {
    const { container, unmount } = await mountRack();
    act(() => { fireEvent.change(container.querySelector('.rack-search input'), { target: { value: 'gain' } }); });
    await add(container, GAIN.seoName);
    await waitFor(() => expect(devices()).toEqual(['Modular']));
    unmount();
  });

  it('lands on an OWL Modular with RACK on the Play tab and with Add to rack', async () => {
    for (const [Button, label] of [[RackButton, 'RACK'], [AddToRack, 'Add to rack']]) {
      window.sessionStorage.clear();
      window.history.replaceState(null, '', '/patch/' + GAIN.seoName);
      const router = createMemoryRouter([
        { path: '/patch/:seo', element: <Button patch={GAIN} /> },
        { path: '/rack', element: page() },
      ], { initialEntries: ['/patch/' + GAIN.seoName] });
      const { container, unmount } = render(<RouterProvider router={router} />);
      const button = [...container.querySelectorAll('button')].find((b) => b.textContent === label);
      await act(async () => { fireEvent.click(button); });
      await waitFor(() => expect(window.owlRack && window.owlRack.slots().length).toBeGreaterThan(2));
      expect(devices(), label).toEqual(['Modular']);
      unmount();
    }
  });
});

describe('the patches below the rack', () => {
  it('has a section for each patch in the rack, each linking to its patch page', async () => {
    const { container, router, unmount } = await mountRack();
    const sections = () => [...container.querySelectorAll('.rack-patch')];
    expect(sections()).toEqual([]);
    act(() => { fireEvent.change(container.querySelector('.rack-search input'), { target: { value: 'synthetic' } }); });
    await add(container, GAIN.seoName);
    await waitFor(() => expect(sections().length).toBe(1));
    // the search is hidden once the rack has a device: a patch's menu brings it back; add the second as the page does
    await act(async () => { await window.owlRack.addDevice({ device: 'Modular', patch: { library: BUTTON._id, seoName: BUTTON.seoName } }); });
    await waitFor(() => expect(sections().length).toBe(2));
    expect(sections().map((s) => s.querySelector('h2 a').textContent)).toEqual([GAIN.name, BUTTON.name]);
    expect(sections().map((s) => s.querySelector('h2 a').getAttribute('href'))).toEqual([`/patch/${GAIN.seoName}`, `/patch/${BUTTON.seoName}`]);
    // the parameter assignments on the device, as the rack's own table has them
    const first = sections()[0];
    expect(first.querySelector('h2 .note').textContent).toBe(' on the OWL Modular 1');
    const rows = [...first.querySelectorAll('table tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent));
    expect(rows[0].slice(0, 1)).toEqual(['Gain']);
    expect(rows[0][2]).toMatch(/Knob/);
    // a link opens the patch's page
    await act(async () => { fireEvent.click(first.querySelector('h2 a'), { button: 0 }); });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patch/${GAIN.seoName}`));
    unmount();
  });

  it('drops the section of a patch taken out of the rack', async () => {
    const { container, unmount } = await mountRack();
    await act(async () => { await window.owlRack.addDevice({ device: 'Modular', patch: { library: GAIN._id, seoName: GAIN.seoName } }); });
    await waitFor(() => expect(container.querySelectorAll('.rack-patch').length).toBe(1));
    const slot = window.owlRack.slots().find((s) => s.kind === 'device').slot;
    await act(async () => { window.owlRack.internal.api.removeSlot(slot); });
    await waitFor(() => expect(container.querySelectorAll('.rack-patch').length).toBe(0));
    unmount();
  });
});
