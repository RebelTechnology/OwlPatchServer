import React, { useEffect, useMemo, useRef, useState, useCallback, useSyncExternalStore } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Editor } from '@pd-editor/editor';
import fetchPatchDetails from '../actions/fetchPatchDetails';
import { createPdEditorHost } from './host';
import { PdEditorSession } from './session';
import { editorKindOf } from './eligibility';

const errorText = (e) => (e && e.message ? e.message : String(e));

// The editor page (docs/pd-editor-route.md, section 3), loaded lazily by the route
// /patch/:patchSeoName/editor. It opens the patch's files through the editor host, so a patch that
// is not an editor kind goes back to the patch page, signed-out users get the editor read-only, Compile
// is for `pdlang` patches and signed-in users, and device builds stay on the patch page (D16).
export default function PdEditorPage({ hostFactory = createPdEditorHost }) {
  const { patchSeoName } = useParams();
  const dispatch = useDispatch();
  const reduxStore = useStore();
  const patch = useSelector((state) => state.patchDetails.patches[patchSeoName]);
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
  const requested = useRef(null);

  const addLog = useCallback((level, text) => setLog((l) => [...l, { level, text }]), []);

  useEffect(() => {
    if (patchSeoName && !patch && requested.current !== patchSeoName) {
      requested.current = patchSeoName;
      dispatch(fetchPatchDetails(patchSeoName));
    }
  }, [patchSeoName, patch, dispatch]);

  const kind = patch ? editorKindOf(patch) : undefined;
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

  // Re-render the toolbar when the session's dirty state changes.
  const dirty = useSyncExternalStore(
    useCallback((fn) => (session ? session.subscribe(fn) : () => {}), [session]),
    () => (session ? session.isDirty() : false)
  );

  if (kind === null) {
    return <Navigate to={'/patch/' + patchSeoName} replace />;
  }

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
    host.identity.signIn({ returnTo: '/patch/' + patchSeoName + '/editor' }).catch((e) => addLog('error', errorText(e)));
  };

  const canCompile = kind === 'pdlang';
  const back = (
    <Link to={'/patch/' + patchSeoName}>Back to the patch page</Link>
  );

  return (
    <div className="wrapper flexbox">
      <div className="content-container">
        <div className="patch-library pd-editor-page">
          <h5>{patch ? patch.name : patchSeoName}</h5>
          {loadError && <p className="error-msg" role="alert">Could not open the patch: {loadError}</p>}
          {!session && !loadError && <p>Loading the editor…</p>}
          {session && (
            <div>
              <div className="patch-preview-buttons pd-editor-toolbar">
                {session.writable ? (
                  <button type="button" disabled={!dirty || busy !== null} onClick={onSave}>
                    {busy === 'save' ? 'Saving…' : 'Save'}
                  </button>
                ) : (
                  <span className="pd-editor-readonly">
                    {currentUser.loggedIn ? 'Read only: this is not your patch.' : 'Read only: sign in as the author to edit.'}
                  </span>
                )}
                {canCompile && currentUser.loggedIn === true && (
                  <button type="button" disabled={busy !== null} onClick={onCompile}>
                    {busy === 'compile' ? 'Compiling…' : 'Compile'}
                  </button>
                )}
                {canCompile && currentUser.loggedIn === false && (
                  <button type="button" onClick={onSignIn}>Sign in to compile</button>
                )}
                {conflict && (
                  <button type="button" onClick={() => { setSession(null); setReloads((n) => n + 1); }}>
                    Reload the latest version (drops your unsaved edits)
                  </button>
                )}
                <span> {back}</span>
              </div>
              {kind === 'pd' && (
                <p className="pd-editor-note">
                  Device builds and loading to a device stay on the patch page. {back}
                </p>
              )}
              <div className="pd-editor-frame" style={{ height: '70vh', minHeight: 480 }}>
                <Editor
                  store={session.store}
                  console={log}
                  diagnostics={diagnostics}
                  onMessage={(m) => addLog(m.level, m.text)}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
