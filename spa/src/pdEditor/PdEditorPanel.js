import React, { useEffect, useMemo, useRef, useState, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Editor } from '@pd-editor/editor';
import { createPdEditorHost } from './host';
import { PdEditorSession } from './session';
import NavigationGuard from './NavigationGuard';
import { createRun } from './run';

const noSubscribe = () => () => {};
const noRunState = { state: 'idle', problems: [], widgetValues: null, parameters: [] };
const noParameters = [];
const noChooser = { unavailable: null };
const noInput = { id: 'none', status: 'none', fileName: null, message: null };
const noSources = [];

// The in-browser compiler could not be fetched because the site does not serve the pdlang artefact
// (artefact.ts: "<url> answered 404", "is not JSON", "names no version"; the compile Worker: "<url of
// pdlang.wasm or pdlang.js> answered 404"). The operator installs it by hand (D37, docs/install.md).
const NO_ARTEFACT = /answered 4\d\d|is not JSON|names no version/;

export const NOT_INSTALLED = 'Run unavailable: the compiler file (pdlang.wasm) is not installed on this server.';

// What the Run button says when Run cannot start or failed, from the compiler's state and the run's
// problems (docs/pd-editor-run.md, section 3). `null` while there is nothing to say. When the in-browser
// compiler cannot start, a signed-out Run fails at once (run.js, signedInOnly) and the note says why, plainly;
// a signed-in Run compiled online instead (D30), so its problem comes first and the reason follows.
export function runMessage({ failed, chooser, problems, signedIn }) {
  if (!failed) return null;
  const first = problems.find((p) => p.diagnostic.severity === 'error') || problems[0];
  if (chooser.unavailable !== null) {
    const missing = NO_ARTEFACT.test(chooser.unavailable);
    if (signedIn && first) {
      const reason = missing
        ? 'the compiler file (pdlang.wasm) is not installed on this server'
        : 'the in-browser compiler could not start (' + chooser.unavailable + ')';
      return 'Run failed: ' + first.diagnostic.message + ' (compiled online: ' + reason + ').';
    }
    if (missing) return NOT_INSTALLED;
    const why = 'Run unavailable: the in-browser compiler could not start (' + chooser.unavailable + ').';
    return signedIn ? why : why + ' Sign in to compile online, or use a browser that can load the compiler.';
  }
  return first ? 'Run failed: ' + first.diagnostic.message : 'Run failed.';
}

const errorText = (e) => (e && e.message ? e.message : String(e));

// The Pd editor on one patch's stored files, with its Run and Compile row (Save is the editor's own button, Editor 0.2.0): the part the editor route
// (PdEditorPage) and the patch page's Source tab (PatchCode) share. It opens the set through the editor
// host; signed-out users and users who are not the owner get it read-only (the host's `writable`),
// Compile is for `pdlang` patches and signed-in users (D30's proxy), device builds stay on the patch
// page (D16). The buttons use the site's own compact button style (`patchcode-toolbar` and
// `btn-large`, as the Source tab's code buttons), in one row with the read-only or status note (B32).
//
// - `kind`: 'pdlang' | 'pd' (eligibility.js); `returnTo`: where "Sign in to compile" comes back to.
// - `file`: the stored file to show; the main file shows the patch, another file of the set is opened
//   as an abstraction document on top of it. Default: the main file.
// - `onDirtyChange(dirty)`: told when unsaved edits appear or are saved, so a host page can warn.
// - `controls`: extra elements at the end of the button row (the route page's link back).
// - `toolbarTarget`: a DOM element the host page gives for the button row (the Source tab's, above its
//   file tabs, where the C++ view has its toolbar, D34 (2)); the row is rendered there through a portal,
//   so it stays part of this panel (one session, one state). Without it the row is above the editor.
// - `canvasTabs`: show the editor's canvas tabs (default true); false where the host page shows its own
//   file tabs (the Source tab, D34 (5)). The editor's breadcrumb still goes up.
// - `frameStyle`: the editor frame's size.
// - `runFactory`: makes the run controller (run.js); tests pass a fake. Run (the button, and the editor's
//   own Run mode) compiles in the browser and plays; see run.js. The editor's Parameters strip shows the
//   controller's `parameters` in Run mode (none: hidden) and its moves call `setParameter`.
export default function PdEditorPanel({
  patch,
  kind,
  returnTo,
  file,
  onDirtyChange,
  controls,
  toolbarTarget,
  canvasTabs = true,
  frameStyle = { height: '70vh', minHeight: 480 },
  hostFactory = createPdEditorHost,
  runFactory = createRun,
}) {
  const dispatch = useDispatch();
  const reduxStore = useStore();
  const currentUser = useSelector((state) => state.currentUser);
  const host = useMemo(
    () => hostFactory({ dispatch, getDialog: () => reduxStore.getState().dialog }),
    [hostFactory, dispatch, reduxStore]
  );

  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [reloads, setReloads] = useState(0);
  const [log, setLog] = useState([]);
  const [diagnostics, setDiagnostics] = useState([]);
  const [busy, setBusy] = useState(null); // 'compile' | null
  const [conflict, setConflict] = useState(false);

  const [runOn, setRunOn] = useState(false); // Run was asked for and not stopped

  const addLog = useCallback((level, text) => setLog((l) => [...l, { level, text }]), []);
  const patchId = patch && kind ? patch._id : null;

  useEffect(() => {
    if (!patchId) {
      return undefined;
    }
    let cancelled = false;
    let opened = null;
    setLoadError(null);
    host.storage.open(patchId).then(
      (set) => {
        if (cancelled) return;
        opened = new PdEditorSession(set);
        setSession(opened);
        setConflict(false);
        setDiagnostics([]);
      },
      (e) => {
        if (!cancelled) setLoadError(errorText(e));
      }
    );
    return () => {
      cancelled = true;
      if (opened) opened.dispose();
    };
  }, [host, patchId, reloads]);

  // Show the file asked for (a file tab of the Source tab).
  useEffect(() => {
    if (session && file) {
      session.show(file);
    }
  }, [session, file]);

  // Re-render the button row when the session's dirty state changes.
  const dirty = useSyncExternalStore(
    useCallback((fn) => (session ? session.subscribe(fn) : () => {}), [session]),
    () => (session ? session.isDirty() : false)
  );

  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Reloading or closing the page with unsaved edits asks first (in-app navigation: NavigationGuard).
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  useEffect(() => () => {
    if (onDirtyChange) onDirtyChange(false);
  }, [onDirtyChange]);

  // Run mode: one controller per opened session, made on the first render with it (nothing heavy loads
  // until the first Run). The editor's mode and the Run button both drive it; Run needs a click, so a
  // read-only patch that opens in Run mode stays silent until Run is pressed.
  const run = useMemo(
    () => (session
      ? runFactory({
        source: session.runSource(),
        online: host.compiler,
        signedIn: currentUser.loggedIn === true,
        say: (level, text) => addLog(level, text),
        print: (text) => addLog('info', text),
      })
      : null),
    // the factory is per session; a sign-in is passed on below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, runFactory, host, addLog]
  );
  const controller = run ? run.controller : null;
  useEffect(() => () => {
    if (run && run.dispose) run.dispose();
    else if (run && run.controller.dispose) run.controller.dispose();
  }, [run]);
  useEffect(() => {
    if (run && run.setSignedIn) run.setSignedIn(currentUser.loggedIn === true);
  }, [run, currentUser.loggedIn]);
  useEffect(() => (session && controller ? session.subscribe(() => controller.edited && controller.edited()) : undefined), [session, controller]);

  const runSnap = useSyncExternalStore(
    controller ? controller.subscribe : noSubscribe,
    controller ? controller.getSnapshot : () => noRunState
  );
  // B62/B64: the editor's Parameters strip (OWL's Channel-A..H knobs and Push/B1..B8 buttons of the running
  // patch) shows in Run mode when the controller's snapshot has any; a move sets the value in the patch.
  const onParameter = useCallback((name, value) => {
    if (controller && controller.setParameter) Promise.resolve(controller.setParameter(name, value)).catch(() => {});
  }, [controller]);
  // D38: the editor's audio input select (Run mode, above the canvas) over the controller's input sources. Absent
  // when the controller has none (a fake or an older run package). No Input is the controller's default; only
  // choosing Microphone asks the browser for it.
  const inputSources = runSnap.inputSources || noSources;
  const input = runSnap.input || noInput;
  const audioInput = useMemo(
    () => (inputSources.length === 0 || !controller || !controller.setInput
      ? undefined
      : {
        options: inputSources.map((s) => ({ id: s.id, label: s.label, group: s.group, file: s.kind === 'file' })),
        value: input.id,
        detail: input.message
          ?? (input.status === 'starting' ? 'starting…'
            : input.fileName && input.id === 'file' ? input.fileName
              : runSnap.inputs === 0 && input.id !== 'none' ? 'this patch has no adc~' : null),
        error: input.status === 'failed',
        onChange: (id, file) => { Promise.resolve(controller.setInput(id, file)).catch(() => {}); },
      }),
    [inputSources, input, runSnap.inputs, controller]
  );
  const chooser = run && run.chooser ? run.chooser : null;
  const compilerState = useSyncExternalStore(
    chooser ? chooser.subscribe : noSubscribe,
    chooser ? chooser.getState : () => noChooser
  );
  const mode = useSyncExternalStore(
    useCallback((fn) => (session ? session.store.subscribe(fn) : () => {}), [session]),
    () => (session ? session.store.getSnapshot().mode : 'edit')
  );
  // The mode a session opens in (a read-only patch opens in Run) is not a request to run.
  const lastMode = useRef(null);
  const lastSession = useRef(null);
  useEffect(() => {
    if (lastSession.current !== session) {
      lastSession.current = session;
      lastMode.current = mode;
      return;
    }
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    if (!controller) return;
    if (mode === 'run') {
      setRunOn(true);
      controller.run(false);
    } else {
      setRunOn(false);
      controller.edit();
    }
  }, [mode, controller]);

  const onRun = () => {
    setRunOn(true);
    if (session.store.getSnapshot().mode !== 'run') {
      lastMode.current = 'run';
      session.store.setMode('run');
    }
    controller.run(false);
  };
  const onStop = () => {
    setRunOn(false);
    controller.edit();
    if (session.writable && session.store.getSnapshot().mode !== 'edit') {
      lastMode.current = 'edit';
      session.store.setMode('edit');
    }
  };

  // The editor's own Save button calls this (Editor 0.2.0, onSave): the host decides what saving means. A
  // rejection shows as the button's "Save failed" state; the host still owns If-Match (a conflict offers the reload).
  const onSave = async () => {
    let r;
    try {
      r = await session.save(host.storage);
    } catch (e) {
      addLog('error', 'Not saved: ' + errorText(e));
      throw e;
    }
    if (r.status === 'conflict') {
      const text = 'Not saved: ' + r.conflicts.map((c) => c.name).join(', ') + ' was changed elsewhere.';
      setConflict(true);
      addLog('error', text);
      throw new Error(text);
    }
    if (r.status === 'saved') {
      addLog('info', 'Saved.');
    }
  };

  const onCompile = async () => {
    setBusy('compile');
    setDiagnostics([]);
    try {
      const r = await host.compiler.compile(session.compileRequest());
      setDiagnostics(r.diagnostics);
      if (r.ok) {
        addLog('info', 'Compiled ' + session.main + ' (' + r.wasm.length + ' bytes, ' + r.diagnostics.length + ' warnings).');
      } else {
        const errors = r.diagnostics.filter((d) => d.severity === 'error').length;
        addLog('error', 'Compile failed (' + errors + ' errors).');
      }
    } catch (e) {
      addLog('error', 'Compile failed: ' + (e && e.code ? e.code + ': ' : '') + errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const onSignIn = () => {
    host.identity.signIn({ returnTo }).catch((e) => addLog('error', errorText(e)));
  };

  if (loadError) {
    return <p className="error-msg" role="alert">Could not open the patch: {loadError}</p>;
  }
  if (!session) {
    return <p className="pd-editor-loading">Loading the editor…</p>;
  }

  const canCompile = kind === 'pdlang';
  const compilingRun = runSnap.state === 'compiling';
  const failed = runSnap.state === 'failed';
  const playing = runOn && runSnap.state === 'running';
  const runNote = runMessage({
    failed,
    chooser: compilerState,
    problems: runSnap.problems,
    signedIn: currentUser.loggedIn === true,
  });
  const runDiagnostics = runSnap.problems.map((p) => p.diagnostic);
  let note = null;
  if (!session.writable) {
    note = currentUser.loggedIn ? 'Read only: this is not your patch.' : 'Read only: sign in as the author to edit.';
  } else if (dirty) {
    note = 'Unsaved changes.';
  }

  const row = (
    <div className="patchcode-toolbar pd-editor-toolbar" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline' }}>
      {compilingRun ? (
        <button type="button" className="btn-large pd-editor-run" disabled>Compiling…</button>
      ) : (
        <button type="button" className="btn-large pd-editor-run" onClick={playing ? onStop : onRun}>
          {playing ? 'Stop' : 'Run'}
        </button>
      )}
      {canCompile && currentUser.loggedIn === true && (
        <button type="button" className="btn-large pd-editor-compile" disabled={busy !== null} onClick={onCompile}>
          {busy === 'compile' ? 'Compiling…' : 'Compile'}
        </button>
      )}
      {canCompile && currentUser.loggedIn === false && (
        <button type="button" className="btn-large pd-editor-sign-in" onClick={onSignIn}>Sign in to compile</button>
      )}
      {conflict && (
        <button type="button" className="btn-large" onClick={() => { setSession(null); setReloads((n) => n + 1); }}>
          Reload the latest version (drops your unsaved edits)
        </button>
      )}
      {runNote && (
        <span className="error-msg pd-editor-run-note" role="alert" style={{ marginRight: 15 }}>{runNote}</span>
      )}
      {note && (
        <span className={session.writable ? 'pd-editor-status' : 'pd-editor-readonly'} style={{ marginRight: 15 }}>{note}</span>
      )}
      {controls}
    </div>
  );

  return (
    <div className="pd-editor-panel">
      <NavigationGuard when={dirty} />
      {toolbarTarget ? createPortal(row, toolbarTarget) : row}
      <div className="pd-editor-frame" style={frameStyle}>
        <Editor
          store={session.store}
          {...(session.writable ? { onSave, dirty } : {})}
          console={log}
          diagnostics={runDiagnostics.length > 0 ? runDiagnostics : diagnostics}
          running={playing}
          compiling={compilingRun}
          onWidgetAction={(ref, action) => controller.act(ref, action)}
          {...(runSnap.widgetValues ? { widgetValues: runSnap.widgetValues } : {})}
          parameters={runSnap.parameters || noParameters}
          onParameter={onParameter}
          {...(audioInput ? { audioInput } : {})}
          canvasTabs={canvasTabs}
          onMessage={(m) => addLog(m.level, m.text)}
        />
      </div>
    </div>
  );
}
