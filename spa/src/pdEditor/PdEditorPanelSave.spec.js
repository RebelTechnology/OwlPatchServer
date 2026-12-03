import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

// The editor is replaced by a stub that records its props: the panel hands it onSave and dirty (Editor 0.2.0).
const seen = { props: null };
vi.mock('@pd-editor/editor', () => ({
  Editor: (props) => {
    seen.props = props;
    return <div className="pde-editor" />;
  },
}));

import PdEditorPanel from './PdEditorPanel';

const MAIN = '#N canvas 0 50 450 300 12;\n#X obj 30 30 loadbang;\n';

function fakeHost({ writable = true, save } = {}) {
  return {
    storage: {
      open: vi.fn(async () => ({
        id: 'p1',
        name: 'p',
        main: 'main.pd',
        kind: 'pd',
        writable,
        files: [{ name: 'main.pd', bytes: new TextEncoder().encode(MAIN), version: '"v1"' }],
      })),
      save: save || vi.fn(async () => ({ saved: { 'main.pd': '"v2"' } })),
    },
    identity: { signIn: vi.fn(async () => {}) },
    compiler: { compile: vi.fn() },
  };
}

const chooserState = { unavailable: null };
const makeRun = () => {
  const snap = { state: 'idle', problems: [], widgetValues: null, inputSources: [], input: { id: 'none', status: 'none', fileName: null, message: null }, inputs: null };
  return {
    controller: {
      subscribe: () => () => {},
      getSnapshot: () => snap,
      run: vi.fn(async () => {}),
      edit: vi.fn(),
      edited: vi.fn(),
      act: vi.fn(),
      setParameter: vi.fn(async () => true),
      setInput: vi.fn(async () => true),
      dispose: vi.fn(),
    },
    chooser: { subscribe: () => () => {}, getState: () => chooserState },
    setSignedIn: vi.fn(),
  };
};

function show(host) {
  const run = makeRun();
  const store = createStore((s) => s, { currentUser: { loggedIn: true }, dialog: { isOpen: false } });
  return render(
    <Provider store={store}>
      <PdEditorPanel patch={{ _id: 'p1' }} kind="pd" hostFactory={() => host} runFactory={() => run} />
    </Provider>
  );
}

// An edit through the session's store, as the editor makes one.
const edit = () => act(() => { expect(seen.props.store.placeObject(10, 10, 'print').ok).toBe(true); });

afterEach(() => {
  cleanup();
  seen.props = null;
});

describe('PdEditorPanel and the editor\'s Save button', () => {
  it('passes onSave and dirty to the editor and has no Save button of its own', async () => {
    const host = fakeHost();
    const { container } = show(host);
    await waitFor(() => expect(seen.props).not.toBeNull());
    expect(typeof seen.props.onSave).toBe('function');
    expect(seen.props.dirty).toBe(false);
    expect(container.querySelector('.pd-editor-save')).toBeNull();
    expect(container.querySelector('.pd-editor-run')).not.toBeNull();
  });

  it('passes dirty after an edit; onSave saves the session through the host storage and clears it', async () => {
    const host = fakeHost();
    show(host);
    await waitFor(() => expect(seen.props).not.toBeNull());
    edit();
    await waitFor(() => expect(seen.props.dirty).toBe(true));
    await act(async () => {
      await seen.props.onSave();
    });
    expect(host.storage.save).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(seen.props.dirty).toBe(false));
  });

  it('onSave rejects on a conflict and the host toolbar offers the reload', async () => {
    const save = vi.fn(async () => ({ status: 'conflict', saved: {}, conflicts: [{ name: 'main.pd', currentVersion: '"v9"' }] }));
    const host = fakeHost({ save });
    const { findByText } = show(host);
    await waitFor(() => expect(seen.props).not.toBeNull());
    edit();
    let error = null;
    await act(async () => {
      await seen.props.onSave().catch((e) => { error = e; });
    });
    expect(error && error.message).toContain('main.pd was changed elsewhere');
    expect(await findByText(/Reload the latest version/)).not.toBeNull();
    expect(seen.props.dirty).toBe(true);
  });

  it('onSave rejects on a storage failure, so the editor shows "Save failed"', async () => {
    const host = fakeHost({ save: vi.fn(async () => { throw new Error('backend down'); }) });
    show(host);
    await waitFor(() => expect(seen.props).not.toBeNull());
    edit();
    let error = null;
    await act(async () => {
      await seen.props.onSave().catch((e) => { error = e; });
    });
    expect(error && error.message).toBe('backend down');
  });

  it('does not offer onSave for a read-only session', async () => {
    const host = fakeHost({ writable: false });
    show(host);
    await waitFor(() => expect(seen.props).not.toBeNull());
    expect(seen.props.onSave).toBeUndefined();
  });
});
