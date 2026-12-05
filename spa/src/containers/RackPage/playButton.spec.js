// @vitest-environment jsdom
// The rack's Play button (data-part play, issue82): it reads Sound while the rack is stopped and Stop while it runs,
// and in both states it has the normal button colours of the page (none of the rack's own black-on-accent "on" look).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { RackPage } from './RackPage';

vi.mock('../../index', () => ({ dispatch: () => {} }));

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(here, rel), 'utf8');

describe('the rack Play button', () => {
  const mount = () => {
    const router = createMemoryRouter([{ path: '/rack', element: <RackPage patches={{ isFetching: false, items: [] }} currentUser={{}} fetchPatches={() => {}} /> }],
      { initialEntries: ['/rack'] });
    return render(<RouterProvider router={router} />);
  };

  it('reads Sound stopped and Stop running, in the same colours both ways', async () => {
    // the page's own button rules, as the app loads them (vitest does not process the css import)
    const style = document.createElement('style');
    style.textContent = read('RackPage.css');
    document.head.appendChild(style);
    const { container, unmount } = mount();
    const button = container.querySelector('.rack-host [data-part="play"]');
    expect(button.textContent).toBe('Sound');
    const colours = () => {
      const c = window.getComputedStyle(button);
      return { color: c.color, background: c.backgroundColor, border: c.borderBottomColor, on: button.classList.contains('on') };
    };
    const stopped = colours();
    // a running rack without audio: the rack's context is a stub (start() then only resumes it)
    const rack = window.owlRack;
    rack.internal.ctx = { state: 'suspended', resume: async () => {}, suspend: async () => {} };
    await act(async () => { await rack.start(); });
    expect(button.textContent).toBe('Stop');
    const running = colours();
    expect(running).toEqual(stopped);
    await act(async () => { await rack.stop(); });
    expect(button.textContent).toBe('Sound');
    expect(colours()).toEqual(stopped);
    unmount();
    style.remove();
  });

  it('has no rule that colours the running button differently or black', () => {
    for (const file of ['RackPage.css', '../../rack/rack.css', '../../rack/style.css']) {
      const css = read(file);
      // no rule for a rack-play button in an "on" state
      expect(css, file).not.toMatch(/rack-play\.on/);
      // nor a rack-play rule with the dark text of the old running look
      for (const m of css.matchAll(/([^{}]*rack-play[^{}]*)\{([^}]*)\}/g)) {
        expect(m[2], `${file}: ${m[1].trim()}`).not.toMatch(/#04121c|#000\b|black/i);
      }
    }
  });
});
