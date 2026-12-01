import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import PdEditorPanel from './PdEditorPanel';

// The panel's host-facing layout props (D34 (2), (5)): the button row rendered into a container the
// host page gives (the Source tab's, above its file tabs), and the editor's canvas tabs turned off.
vi.mock('../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const MAIN = '#N canvas 0 50 450 300 12;\n#X obj 30 30 osc~ 440;\n#N canvas 0 50 450 300 sub 0;\n#X restore 30 80 pd sub;\n';

function fakeHost() {
  return {
    storage: {
      open: vi.fn(async () => ({
        id: 'p1',
        name: 'p',
        main: 'main.pd',
        kind: 'pd',
        writable: true,
        files: [{ name: 'main.pd', bytes: new TextEncoder().encode(MAIN), version: '"v1"' }],
      })),
      save: vi.fn(),
    },
    identity: { signIn: vi.fn(async () => {}) },
    compiler: { compile: vi.fn() },
  };
}

function show(props) {
  const store = createStore((s) => s, { currentUser: { loggedIn: true }, dialog: { isOpen: false } });
  const host = fakeHost();
  return render(
    <Provider store={store}>
      <PdEditorPanel patch={{ _id: 'p1' }} kind="pd" hostFactory={() => host} {...props} />
    </Provider>
  );
}

describe('PdEditorPanel layout props', () => {
  it('renders its button row into the toolbarTarget and hides the canvas tabs when asked', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const { findByText, container } = show({ toolbarTarget: target, canvasTabs: false });
    const save = await findByText('Save');
    expect(target.contains(save)).toBe(true);
    expect(target.querySelector('.patchcode-toolbar.pd-editor-toolbar')).not.toBeNull();
    expect(container.querySelector('.pd-editor-toolbar')).toBeNull();
    expect(container.querySelector('.pde-editor')).not.toBeNull();
    expect(container.querySelector('.pde-tablist')).toBeNull();
    // the breadcrumb stays, with the short title (D34 (1))
    expect(container.querySelector('.pde-crumbs').textContent).toBe('main');
    target.remove();
  });

  it('keeps the row above the editor and the canvas tabs by default (the route page)', async () => {
    const { findByText, container } = show({});
    const save = await findByText('Save');
    const row = container.querySelector('.pd-editor-panel > .pd-editor-toolbar');
    expect(row).not.toBeNull();
    expect(row.contains(save)).toBe(true);
    expect(row.nextElementSibling.className).toBe('pd-editor-frame');
    expect(container.querySelector('.pde-tablist')).not.toBeNull();
  });
});
