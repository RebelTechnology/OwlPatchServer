import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import PdEditorPage from './PdEditorPage';

// Some actions import `dispatch` from src/index.js, which renders the whole app; not wanted here.
vi.mock('../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const enc = (s) => new TextEncoder().encode(s);
const MAIN = '#N canvas 0 50 450 300 12;\n#X obj 30 30 osc~ 440;\n';

function fakeHost({ writable = true, compile } = {}) {
  const storage = {
    open: vi.fn(async () => ({
      id: 'p1',
      name: 'p',
      main: 'main.pd',
      kind: 'pd',
      writable,
      files: [{ name: 'main.pd', bytes: enc(MAIN), version: '"v1"' }],
    })),
    save: vi.fn(async () => ({ status: 'saved', saved: { 'main.pd': '"v2"' } })),
  };
  const host = {
    storage,
    identity: { signIn: vi.fn(async () => {}) },
    compiler: { compile: compile || vi.fn(async () => ({ ok: true, wasm: new Uint8Array(4), diagnostics: [] })) },
  };
  return host;
}

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

function show({ patch, loggedIn, host }) {
  const state = {
    patchDetails: { patches: { 'my-patch': { _id: 'p1', seoName: 'my-patch', name: 'My patch', ...patch } } },
    currentUser: loggedIn === undefined ? { isFetching: true } : { loggedIn },
    dialog: { isOpen: false },
  };
  const store = createStore((s) => s, state);
  const hostFactory = () => host;
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/patch/my-patch/editor']}>
        <Routes>
          <Route path="patch/:patchSeoName/editor" element={<PdEditorPage hostFactory={hostFactory} />} />
          <Route path="patch/:patchSeoName" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
}

describe('PdEditorPage', () => {
  it('opens a pdlang patch for its author, with Save and Compile', async () => {
    const host = fakeHost();
    const { container, findByText, queryByText } = show({ patch: { compilationType: 'pdlang' }, loggedIn: true, host });
    await findByText('Save');
    expect(container.querySelector('.pde-editor')).not.toBeNull();
    expect(host.storage.open).toHaveBeenCalledWith('p1');
    expect(queryByText('Compile')).not.toBeNull();
    expect(queryByText(/Device builds/)).toBeNull();
    expect(host.storage.save).not.toHaveBeenCalled();
  });

  it('compiles through the host and lists the result in the console', async () => {
    const host = fakeHost();
    const { findByText } = show({ patch: { compilationType: 'pdlang' }, loggedIn: true, host });
    fireEvent.click(await findByText('Compile'));
    await waitFor(() => expect(host.compiler.compile).toHaveBeenCalledTimes(1));
    const req = host.compiler.compile.mock.calls[0][0];
    expect(req.mode).toBe('pdlang');
    expect(req.main).toBe('main.pd');
  });

  it('offers sign-in instead of Compile when signed out, and is read-only', async () => {
    const host = fakeHost({ writable: false });
    const { findByText, queryByText } = show({ patch: { compilationType: 'pdlang' }, loggedIn: false, host });
    fireEvent.click(await findByText('Sign in to compile'));
    expect(host.identity.signIn).toHaveBeenCalledWith({ returnTo: '/patch/my-patch/editor' });
    expect(queryByText('Compile')).toBeNull();
    expect(queryByText('Save')).toBeNull();
    expect(queryByText(/Read only/)).not.toBeNull();
  });

  it('does not offer Compile for a pd patch, and points to the patch page for device builds', async () => {
    const host = fakeHost();
    const { findByText, queryByText } = show({ patch: { compilationType: 'pd' }, loggedIn: true, host });
    await findByText('Save');
    expect(queryByText('Compile')).toBeNull();
    expect(queryByText('Sign in to compile')).toBeNull();
    expect(queryByText(/Device builds/)).not.toBeNull();
  });

  it('puts Run and Compile in one row of the site\'s compact buttons; Save is the editor\'s own, in its Mode group', async () => {
    const host = fakeHost();
    const { findByText, container } = show({ patch: { compilationType: 'pdlang' }, loggedIn: true, host });
    const save = await findByText('Save');
    const row = container.querySelector('.patchcode-toolbar.pd-editor-toolbar');
    expect(row).not.toBeNull();
    expect(save.closest('.pd-editor-toolbar')).toBeNull();
    expect(save.closest('.pde-editor')).not.toBeNull();
    expect(save.disabled).toBe(true);
    expect(row.querySelector('.pd-editor-save')).toBeNull();
    expect(row.querySelector('.pd-editor-run').className).toContain('btn-large');
    expect(row.querySelector('.pd-editor-compile').className).toContain('btn-large');
    expect(container.querySelector('.patch-preview-buttons')).toBeNull();
  });

  it('sends a patch that is not a Pd patch back to the patch page', async () => {
    const host = fakeHost();
    const { findByTestId } = show({ patch: { compilationType: 'faust' }, loggedIn: true, host });
    expect((await findByTestId('where')).textContent).toBe('/patch/my-patch');
    expect(host.storage.open).not.toHaveBeenCalled();
  });

  it('says so when the patch cannot be opened', async () => {
    const host = fakeHost();
    host.storage.open = vi.fn(async () => {
      throw new Error('backend down');
    });
    const { findByRole } = show({ patch: { compilationType: 'pdlang' }, loggedIn: true, host });
    expect((await findByRole('alert')).textContent).toContain('backend down');
  });
});
