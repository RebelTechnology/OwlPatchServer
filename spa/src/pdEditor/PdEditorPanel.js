import React, { useEffect, useMemo, useState, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Editor } from '@pd-editor/editor';
import { createPdEditorHost } from './host';
import { PdEditorSession } from './session';
import NavigationGuard from './NavigationGuard';

const errorText = (e) => (e && e.message ? e.message : String(e));

// The Pd editor on one patch's stored files, with its Save and Compile row: the part the editor route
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
  const [busy, setBusy] = useState(null); // 'save' | 'compile' | null
  const [conflict, setConflict] = useState(false);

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

  const onSave = async () => {
    setBusy('save');
    try {
      const r = await session.save(host.storage);
      if (r.status === 'conflict') {
        setConflict(true);
        addLog('error', 'Not saved: ' + r.conflicts.map((c) => c.name).join(', ') + ' was changed elsewhere.');
      } else if (r.status === 'saved') {
        addLog('info', 'Saved.');
      }
    } catch (e) {
      addLog('error', 'Not saved: ' + errorText(e));
    } finally {
      setBusy(null);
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
  let note = null;
  if (!session.writable) {
    note = currentUser.loggedIn ? 'Read only: this is not your patch.' : 'Read only: sign in as the author to edit.';
  } else if (dirty) {
    note = 'Unsaved changes.';
  }

  const row = (
    <div className="patchcode-toolbar pd-editor-toolbar" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline' }}>
      {session.writable && (
        <button type="button" className="btn-large pd-editor-save" disabled={!dirty || busy !== null} onClick={onSave}>
          {busy === 'save' ? 'Saving…' : 'Save'}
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
          console={log}
          diagnostics={diagnostics}
          canvasTabs={canvasTabs}
          onMessage={(m) => addLog(m.level, m.text)}
        />
      </div>
    </div>
  );
}
