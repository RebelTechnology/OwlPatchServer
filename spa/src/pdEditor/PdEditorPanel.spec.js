import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import PdEditorPanel, { NOT_INSTALLED, runMessage } from './PdEditorPanel';

// The panel's host-facing layout props (D34 (2), (5)): the button row rendered into a container the
// host page gives (the Source tab's, above its file tabs), and the editor's canvas tabs turned off.
vi.mock('../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const MAIN = '#N canvas 0 50 450 300 12;\n#X obj 30 30 osc~ 440;\n#N canvas 0 50 450 300 sub 0;\n#X restore 30 80 pd sub;\n';

function fakeHost(writable = true) {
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
      save: vi.fn(),
    },
    identity: { signIn: vi.fn(async () => {}) },
    compiler: { compile: vi.fn() },
  };
}

// A run controller with the snapshot a test sets: the panel only subscribes to it and calls run, edit and act.
function fakeRunFactory(initial = {}) {
  const f = { snap: { state: 'idle', problems: [], widgetValues: null, inputSources: [], input: { id: 'none', status: 'none', fileName: null, message: null }, inputs: null, ...initial }, chooser: { unavailable: null }, listeners: new Set() };
  f.controller = {
    subscribe: (fn) => { f.listeners.add(fn); return () => f.listeners.delete(fn); },
    getSnapshot: () => f.snap,
    run: vi.fn(async () => {}),
    edit: vi.fn(),
    edited: vi.fn(),
    act: vi.fn(),
    setParameter: vi.fn(async () => true),
    setInput: vi.fn(async () => true),
    dispose: vi.fn(),
  };
  const choosers = new Set();
  f.chooserApi = {
    subscribe: (fn) => { choosers.add(fn); return () => choosers.delete(fn); },
    getState: () => f.chooser,
  };
  f.set = (snap, chooser) => {
    f.snap = { ...f.snap, ...snap };
    if (chooser) f.chooser = chooser;
    act(() => { for (const l of [...f.listeners, ...choosers]) l(); });
  };
  f.setSignedIn = vi.fn();
  f.args = null;
  f.make = (args) => { f.args = args; return { controller: f.controller, chooser: f.chooserApi, setSignedIn: f.setSignedIn }; };
  return f;
}

function show(props, loggedIn = true) {
  const store = createStore((s) => s, { currentUser: { loggedIn }, dialog: { isOpen: false } });
  const host = fakeHost();
  return render(
    <Provider store={store}>
      <PdEditorPanel patch={{ _id: 'p1' }} kind="pd" hostFactory={() => host} runFactory={fakeRunFactory().make} {...props} />
    </Provider>
  );
}

describe('PdEditorPanel layout props', () => {
  it('renders its button row into the toolbarTarget and hides the canvas tabs when asked', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const { findByText, container } = show({ toolbarTarget: target, canvasTabs: false });
    await findByText('Save');
    expect(target.querySelector('.pd-editor-run')).not.toBeNull();
    expect(target.querySelector('.pd-editor-save')).toBeNull();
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
    await findByText('Save');
    const row = container.querySelector('.pd-editor-panel > .pd-editor-toolbar');
    expect(row).not.toBeNull();
    expect(row.querySelector('.pd-editor-run')).not.toBeNull();
    expect(row.nextElementSibling.className).toBe('pd-editor-frame');
    expect(container.querySelector('.pde-tablist')).not.toBeNull();
  });
});

const problem = (message) => ({ diagnostic: { severity: 'error', code: 'x', message, notes: [], file: null, line: null, column: null, box: null } });

function showRun(run, { loggedIn = true, kind = 'pdlang', writable = true } = {}) {
  const store = createStore((s) => s, { currentUser: { loggedIn }, dialog: { isOpen: false } });
  return render(
    <Provider store={store}>
      <PdEditorPanel patch={{ _id: 'p1' }} kind={kind} hostFactory={() => fakeHost(writable)} runFactory={run.make} />
    </Provider>
  );
}

const runBtn = async (container) => {
  await waitFor(() => expect(container.querySelector('.pd-editor-run')).not.toBeNull());
  return container.querySelector('.pd-editor-run');
};

describe('PdEditorPanel Run (B24 L2)', () => {
  it('shows Run for pd and pdlang patches, signed in or not, and gives the controller the set', async () => {
    for (const [kind, loggedIn] of [['pd', true], ['pdlang', false]]) {
      const run = fakeRunFactory();
      const { container, unmount } = showRun(run, { kind, loggedIn });
      expect((await runBtn(container)).textContent).toBe('Run');
      expect(container.querySelector('.pd-editor-run-note')).toBeNull();
      expect(run.args.signedIn).toBe(loggedIn);
      expect(run.args.source.main).toBe('main.pd');
      expect(run.args.source.files().map((f) => f.name)).toEqual(['main.pd']);
      unmount();
    }
  });

  it('does not run by itself when a read-only patch opens in Run mode', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run, { writable: false });
    await runBtn(container);
    expect(run.controller.run).not.toHaveBeenCalled();
    expect(container.querySelector('.pd-editor-run-note')).toBeNull();
  });

  it('Run starts the controller from the click, then reads Stop while it plays, and Stop turns DSP off', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run);
    fireEvent.click(await runBtn(container));
    expect(run.controller.run).toHaveBeenCalledTimes(1);
    expect(run.controller.run).toHaveBeenCalledWith(false);
    run.set({ state: 'compiling' });
    expect(container.querySelector('.pd-editor-run').textContent).toBe('Compiling…');
    expect(container.querySelector('.pd-editor-run').disabled).toBe(true);
    run.set({ state: 'running' });
    expect(container.querySelector('.pd-editor-run').textContent).toBe('Stop');
    fireEvent.click(container.querySelector('.pd-editor-run'));
    expect(run.controller.edit).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.pd-editor-run').textContent).toBe('Run');
  });

  it('shows the compiler message of a failed Run and keeps the button', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run);
    fireEvent.click(await runBtn(container));
    run.set({ state: 'failed', problems: [problem('r Channel-A has no sender')] });
    await waitFor(() => expect(container.querySelector('.pd-editor-run-note').textContent).toBe('Run failed: r Channel-A has no sender'));
    expect(container.querySelector('.pd-editor-run').textContent).toBe('Run');
  });

  it('says plainly that Run is unavailable when the server has no compiler file (D37), signed out', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run, { loggedIn: false });
    fireEvent.click(await runBtn(container));
    run.set(
      { state: 'failed', problems: [problem('Run unavailable: the in-browser compiler could not start, and compiling online needs a sign-in.')] },
      { unavailable: 'http://x/pdlang/version.json answered 404' }
    );
    const note = () => container.querySelector('.pd-editor-run-note').textContent;
    await waitFor(() => expect(note()).toBe(NOT_INSTALLED));
    expect(note()).toBe('Run unavailable: the compiler file (pdlang.wasm) is not installed on this server.');
    expect(container.querySelector('.pd-editor-run').textContent).toBe('Run');
  });

  it('names the missing compiler file whichever part of the artefact is missing', () => {
    const base = { failed: true, problems: [], signedIn: false };
    for (const why of [
      'http://x/pdlang/version.json answered 404',
      'http://x/pdlang/version.json is not JSON',
      'http://x/pdlang/0123456789abcdef0123456789abcdef01234567/pdlang.wasm answered 404',
      'The compiler failed: http://x/pdlang/0123456789abcdef0123456789abcdef01234567/pdlang.js answered 404',
    ]) {
      expect(runMessage({ ...base, chooser: { unavailable: why } })).toBe(NOT_INSTALLED);
      expect(runMessage({ ...base, signedIn: true, chooser: { unavailable: why } })).toBe(NOT_INSTALLED);
    }
  });

  it('signed in, puts the online compile\'s problem first and the missing file after it', () => {
    const base = { failed: true, problems: [problem('r Channel-A has no sender')], signedIn: true };
    expect(runMessage({ ...base, chooser: { unavailable: 'x answered 404' } })).toBe(
      'Run failed: r Channel-A has no sender (compiled online: the compiler file (pdlang.wasm) is not installed on this server).'
    );
    expect(runMessage({ ...base, chooser: { unavailable: 'it crashed' } })).toBe(
      'Run failed: r Channel-A has no sender (compiled online: the in-browser compiler could not start (it crashed)).'
    );
  });

  it('does not offer the sign-in hint to a signed-in user, and names a start failure', () => {
    const base = { failed: true, problems: [], signedIn: true };
    expect(runMessage({ ...base, chooser: { unavailable: 'it crashed' } })).toBe('Run unavailable: the in-browser compiler could not start (it crashed).');
    expect(runMessage({ ...base, signedIn: false, chooser: { unavailable: 'it crashed' } })).toContain('Sign in to compile online');
    expect(runMessage({ ...base, chooser: { unavailable: null } })).toBe('Run failed.');
    expect(runMessage({ ...base, failed: false, chooser: { unavailable: 'x' } })).toBeNull();
  });

  it('passes the sign-in state on to the compiler', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run);
    await runBtn(container);
    expect(run.setSignedIn).toHaveBeenCalledWith(true);
  });

  it('disposes the controller when the panel goes', async () => {
    const run = fakeRunFactory();
    const { container, unmount } = showRun(run);
    await runBtn(container);
    unmount();
    expect(run.controller.dispose).toHaveBeenCalled();
  });

  const OWL = [
    { name: 'Channel-A', label: 'A', kind: 'knob', min: 0, max: 1, default: 0.5, value: 0.5, live: true },
    { name: 'Channel-B', label: 'B', kind: 'knob', min: 0, max: 1, default: 0.5, value: 0.25, live: true },
    { name: 'Channel-Push', label: 'Push', kind: 'button', min: 0, max: 1, default: 0, value: 0, live: true },
  ];

  // D38: the editor's "Audio input" select, from the controller's input sources, in Run mode.
  it("shows the controller's audio input select in Run mode, No Input chosen, and a choice calls setInput", async () => {
    const sources = [
      { id: 'none', label: 'No Input', kind: 'none', group: null },
      { id: 'mic', label: 'Microphone', kind: 'microphone', group: null },
      { id: 'gtr-jazz', label: 'Jazz Guitar', kind: 'sound', group: 'Sounds', url: '/audio/gtr-jazz.mp3' },
      { id: 'file', label: 'Audio file...', kind: 'file', group: null },
    ];
    const run = fakeRunFactory({ inputSources: sources, input: { id: 'none', status: 'none', fileName: null, message: null }, inputs: 1 });
    const { container } = showRun(run, { loggedIn: false });
    fireEvent.click(await runBtn(container));
    run.set({ state: 'running' });
    await waitFor(() => expect(container.querySelector('.pde-input select')).not.toBeNull());
    const select = container.querySelector('.pde-input select');
    expect(select.value).toBe('none');
    expect([...select.options].map((o) => o.textContent)).toEqual(['No Input', 'Microphone', 'Jazz Guitar', 'Audio file...']);
    expect(run.controller.setInput).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: 'gtr-jazz' } });
    expect(run.controller.setInput).toHaveBeenCalledWith('gtr-jazz', undefined);
  });

  it("shows the controller's OWL parameters in Run mode, signed in and out, and a move calls setParameter (B64)", async () => {
    for (const loggedIn of [true, false]) {
      const run = fakeRunFactory();
      const { container, unmount } = showRun(run, { loggedIn });
      fireEvent.click(await runBtn(container));
      run.set({ state: 'running', parameters: OWL });
      await waitFor(() => expect(container.querySelector('.pde-params')).not.toBeNull());
      const names = [...container.querySelectorAll('.pde-params [data-parameter]')].map((e) => e.getAttribute('data-parameter'));
      expect(names).toEqual(['Channel-A', 'Channel-B', 'Channel-Push']);
      const slider = container.querySelector('[data-parameter="Channel-A"] input[type="range"]');
      expect(Number(slider.value)).toBe(0.5);
      fireEvent.change(slider, { target: { value: '0.75' } });
      expect(run.controller.setParameter).toHaveBeenCalledWith('Channel-A', 0.75);
      const push = container.querySelector('button[data-parameter="Channel-Push"]');
      fireEvent.keyDown(push, { key: ' ' });
      expect(run.controller.setParameter).toHaveBeenCalledWith('Channel-Push', 1);
      fireEvent.keyUp(push, { key: ' ' });
      expect(run.controller.setParameter).toHaveBeenCalledWith('Channel-Push', 0);
      unmount();
    }
  });

  it('hides the strip for a patch with no parameters, and in Edit mode', async () => {
    const run = fakeRunFactory();
    const { container } = showRun(run);
    fireEvent.click(await runBtn(container));
    run.set({ state: 'running', parameters: [] });
    expect(container.querySelector('.pde-params')).toBeNull();
    run.set({ parameters: OWL });
    await waitFor(() => expect(container.querySelector('.pde-params')).not.toBeNull());
    fireEvent.click(container.querySelector('.pd-editor-run')); // Stop: back to Edit
    await waitFor(() => expect(container.querySelector('.pde-params')).toBeNull());
  });

  it('shows the strip in the Source tab layout too (toolbar elsewhere, no canvas tabs)', async () => {
    const run = fakeRunFactory();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const store = createStore((s) => s, { currentUser: { loggedIn: false }, dialog: { isOpen: false } });
    const { container } = render(
      <Provider store={store}>
        <PdEditorPanel patch={{ _id: 'p1' }} kind="pd" hostFactory={() => fakeHost(false)} runFactory={run.make} toolbarTarget={target} canvasTabs={false} />
      </Provider>
    );
    await waitFor(() => expect(target.querySelector('.pd-editor-run')).not.toBeNull());
    fireEvent.click(target.querySelector('.pd-editor-run'));
    run.set({ state: 'running', parameters: OWL });
    await waitFor(() => expect(container.querySelector('.pde-params')).not.toBeNull());
    target.remove();
  });

  it('keeps the Compile button for signed-in pdlang patches', async () => {
    const run = fakeRunFactory();
    const { findByText } = showRun(run);
    expect(await findByText('Compile')).toBeTruthy();
  });
});
