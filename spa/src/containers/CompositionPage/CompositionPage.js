import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import apiRequest from '../../utils/apiRequest';
import { fetchPatches } from '../../actions';
import { searchPatches } from '../RackPage/searchPatches';
import {
  CONTROLS, addFx, assign, controlOf, emptyDocument, fromSaved, moveFx, problems, reconnect, removeFx, setTarget, toBody, unassign,
} from '../../lib/composition';
import CompositionGraph from './CompositionGraph';
import './CompositionPage.css';

const MAX_RESULTS = 12;

// A number the user types: kept as text while it is edited ("-", "0."), and handed on once it is a number.
function NumberField({ value, onChange, label }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((old) => (Number(old) === value ? old : String(value))); }, [value]);
  return (
    <input type="text" inputMode="decimal" aria-label={label} value={text}
      className={text.trim() === '' || !Number.isFinite(Number(text)) ? 'invalid' : ''}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(Number(e.target.value))) onChange(Number(e.target.value));
      }} />
  );
}

const jsonOf = (response) => response.json().catch(() => ({ success: false, message: 'The server did not answer.' }));

// /compose and /compose/:id: the composition editor. A series chain of library fx on a signal graph, the OWL's
// hardware controls assigned to their parameters with a scale and an offset, saved to the user's compositions.
const CompositionPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const currentUser = useSelector((s) => s.currentUser) || {};
  const patches = useSelector((s) => s.patches) || { items: [] };
  const [doc, setDoc] = useState(emptyDocument());
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState({ message: '', error: '', loading: !!id });
  const [saved, setSaved] = useState([]);
  const [pick, setPick] = useState({ control: 'A', target: '' });
  const [busy, setBusy] = useState(false);
  const [built, setBuilt] = useState(null);
  const [build, setBuild] = useState({ running: false, results: [] });
  const justSaved = useRef(null);
  const loggedIn = !!currentUser.loggedIn;

  useEffect(() => {
    if (!patches.items.length && !patches.isFetching) dispatch(fetchPatches());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadList = () => {
    if (!loggedIn) { setSaved([]); return Promise.resolve(); }
    return apiRequest('/compositions').then(jsonOf).then((body) => setSaved(body.success === false ? [] : body.result)).catch(() => {});
  };
  useEffect(() => { loadList(); }, [loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!id) {
      setDoc(emptyDocument());
      setStatus({ message: '', error: '', loading: false });
      return undefined;
    }
    if (justSaved.current === id) { justSaved.current = null; return undefined; }
    let live = true;
    setStatus({ message: '', error: '', loading: true });
    apiRequest('/compositions/' + encodeURIComponent(id)).then(jsonOf).then((body) => {
      if (!live) return;
      if (body.success === false) { setStatus({ message: '', error: body.message || 'Could not load the composition.', loading: false }); return; }
      setDoc(fromSaved(body.result));
      setBuilt(body.result.built || null);
      setBuild({ running: false, results: [] });
      setSelected(null);
      setStatus({ message: '', error: '', loading: false });
    }).catch((e) => live && setStatus({ message: '', error: e.message, loading: false }));
    return () => { live = false; };
  }, [id, loggedIn]);

  const fail = (error) => setStatus({ message: '', error, loading: false });
  const edit = (change) => {
    if (change.error) { fail(change.error); return; }
    setDoc(change);
    setStatus((s) => ({ ...s, message: '', error: '' }));
  };

  // the fx's ports and parameters come from the library's own record of the patch
  const addPatch = (patch) => {
    setBusy(true);
    apiRequest('/patch/?seoName=' + encodeURIComponent(patch.seoName)).then(jsonOf).then((body) => {
      if (body.success === false || !body.result) throw new Error(body.message || `Could not read ${patch.name} from the library.`);
      edit(addFx(doc, body.result));
    }).catch((e) => fail(e.message)).then(() => setBusy(false));
  };

  const onParameter = (box, name) => {
    if (!selected) { fail('Choose a control first.'); return; }
    const driver = controlOf(doc, box, name);
    edit(driver === selected ? unassign(doc, selected, box, name) : assign(doc, selected, box, name));
  };

  // a cable dropped on a parameter (`from`: where it was picked up), taken off one, or moved to another control
  const onPatch = (control, box, name, from) => edit(reconnect(doc, control, box, name, from));
  const onUnpatch = (control, box, name) => edit(unassign(doc, control, box, name));
  const onRepatch = (control, box, name) => edit(reconnect(doc, control, box, name, { box, parameter: name }));

  const errors = problems(doc);
  // Saves the composition; resolves to its id, or null after showing why it could not be saved.
  const persist = () => {
    const body = toBody(doc);
    setStatus({ message: '', error: '', loading: false });
    return apiRequest(id ? '/compositions/' + encodeURIComponent(id) : '/compositions', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(jsonOf).then((result) => {
      if (result.success === false) { fail(result.message || 'Could not save.'); return null; }
      setStatus({ message: 'Saved.', error: '', loading: false });
      loadList();
      if (!id) { justSaved.current = result.result.id; navigate('/compose/' + result.result.id, { replace: true }); }
      return result.result.id;
    }).catch((e) => { fail(e.message); return null; });
  };
  const save = () => { persist(); };

  // Builds the saved composition for each OWL platform (the first also makes the web build that plays here).
  const buildPlatform = (compositionId, platform) => apiRequest('/compositions/' + encodeURIComponent(compositionId) + '/build', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform }),
  }).then(jsonOf).then((r) => ({ platform, ...r, success: r.success === true })).catch((e) => ({ platform, success: false, message: e.message }));
  const buildComposition = () => {
    setBuild({ running: true, results: [] });
    persist().then((compositionId) => {
      if (!compositionId) { setBuild({ running: false, results: [] }); return undefined; }
      return buildPlatform(compositionId, 'OWL2')
        .then((first) => {
          setBuild({ running: true, results: [first] });
          return first.success ? buildPlatform(compositionId, 'OWL3').then((second) => [first, second]) : [first];
        })
        .then((results) => {
          const done = results.find((r) => r.success && r.seoName);
          if (done) setBuilt({ patchId: done.patchId, seoName: done.seoName });
          setBuild({ running: false, results });
        });
    });
  };

  const found = searchPatches(patches.items, term, currentUser).slice(0, MAX_RESULTS);
  const free = [];
  doc.chain.forEach((b) => b.parameters.forEach((p) => { if (!controlOf(doc, b.id, p.name)) free.push({ key: `${b.id}|${p.name}`, text: `${b.id} · ${p.name}` }); }));
  const target = free.some((f) => f.key === pick.target) ? pick.target : (free[0] ? free[0].key : '');

  return (
    <div className="wrapper flexbox" style={{ minHeight: 'calc(100vh - 137px)' }}>
      <div className="content-container" id="composition-page">
        <h2>{id ? 'Edit composition' : 'New composition'}</h2>
        <p className="composition-intro">
          Chain library fx between the audio input and output, then assign the device's controls to their parameters.
          Audio runs left to right; controls are patched to parameters with cables.
        </p>
        {status.loading && <p id="composition-loading">Loading…</p>}
        {status.error && <p id="composition-error" className="composition-error" role="alert">{status.error}</p>}
        {status.message && <p id="composition-status" className="composition-message" role="status">{status.message}</p>}

        <div className="composition-toolbar">
          <label>Name <input id="composition-name" type="text" maxLength={100} value={doc.name}
            onChange={(e) => edit({ ...doc, name: e.target.value })} /></label>
          <button type="button" id="composition-save" disabled={!loggedIn || errors.length > 0} onClick={save}>Save</button>
          <button type="button" id="composition-build" disabled={!loggedIn || errors.length > 0 || !doc.chain.length || build.running}
            onClick={buildComposition} title="Save, then build the composition as a patch">{build.running ? 'Building…' : 'Build'}</button>
          {id && <Link id="composition-new" to="/compose">New composition</Link>}
        </div>
        {!loggedIn && <p id="composition-signin" className="note">Sign in to save compositions. <Link to="/login">Sign in</Link></p>}

        {(build.results.length > 0 || built) && (
          <section className="composition-build" id="composition-build-result">
            <h3>Build</h3>
            {build.results.map((r) => (
              <div key={r.platform} className={r.success ? 'composition-build-ok' : 'composition-build-failed'} data-platform={r.platform} data-success={String(r.success)}>
                <strong>{r.platform}: {r.success ? 'built' : 'failed'}.</strong>{' '}
                {!r.success && <span className="composition-error">{r.message}</span>}
                {r.errors && r.errors.length > 0 && (
                  <ul className="composition-build-errors">{r.errors.map((e) => (
                    <li key={e.box} data-box={e.box}>
                      {e.diagnostics && e.diagnostics.length ? e.message.split('\n')[0] : e.message}
                      {e.diagnostics && e.diagnostics.length > 0 && <pre className="composition-build-log">{e.diagnostics.join('\n')}</pre>}
                    </li>
                  ))}</ul>
                )}
                {((!(r.errors && r.errors.length) && r.stderr) || (r.success && r.stdout)) && <pre className="composition-build-log">{(r.success ? r.stdout : r.stderr).trim()}</pre>}
              </div>
            ))}
            {built && (
              <p id="composition-built">
                The built patch is <Link to={'/patch/' + built.seoName} id="composition-built-link">{built.seoName}</Link>, private to you:
                open it to play it here or load it on your device.
              </p>
            )}
          </section>
        )}

        <div className="composition-graph-box">
          <CompositionGraph doc={doc} selected={selected} onControl={(c) => setSelected(selected === c ? null : c)} onParameter={onParameter}
            onPatch={onPatch} onUnpatch={onUnpatch} onRepatch={onRepatch} />
        </div>
        <p className="note composition-hint">
          {selected
            ? `Control ${selected} is chosen: click a parameter jack to patch it, or click a patched one again to unpatch it.`
            : 'Drag a cable from a control\'s jack to a parameter\'s jack to patch it; drag a cable end to another jack to move it, or off the jacks to remove it. Or click a control, then the parameter jacks.'}
        </p>

        <div className="composition-panels">
          <section className="composition-panel" id="composition-library">
            <h3>Add fx</h3>
            <input id="composition-search" type="text" value={term} placeholder="Search the library" aria-label="Search the library: name, tag or author"
              onChange={(e) => setTerm(e.target.value)} />
            <ul className="composition-results">
              {found.map((p) => (
                <li key={p._id}>
                  <button type="button" className="composition-add" data-seo={p.seoName} disabled={busy} onClick={() => addPatch(p)}>Add</button> {p.name}
                </li>
              ))}
              {term.trim() && !found.length && <li className="note">No patch found.</li>}
            </ul>
          </section>

          <section className="composition-panel" id="composition-chain-panel">
            <h3>Chain</h3>
            {!doc.chain.length && <p className="note">No fx yet.</p>}
            <ol id="composition-chain" className="composition-chain">
              {doc.chain.map((b, i) => (
                <li key={b.id} data-box={b.id}>
                  <span className="composition-chain-name">{b.id}</span>
                  <span className="note"> {b.language}, {b.inputs} in {b.outputs} out, {b.parameters.length} {b.parameters.length === 1 ? 'parameter' : 'parameters'}</span>
                  <span className="composition-chain-buttons">
                    <button type="button" aria-label={`Move ${b.id} earlier`} disabled={i === 0} onClick={() => edit(moveFx(doc, b.id, -1))}>↑</button>
                    <button type="button" aria-label={`Move ${b.id} later`} disabled={i === doc.chain.length - 1} onClick={() => edit(moveFx(doc, b.id, 1))}>↓</button>
                    <button type="button" aria-label={`Remove ${b.id}`} onClick={() => edit(removeFx(doc, b.id))}>Remove</button>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className="composition-panel" id="composition-assignments">
            <h3>Controls</h3>
            <p className="note">A parameter is its control's value (0 to 1) times the scale, plus the offset.</p>
            {doc.assignments.map((a) => (
              <fieldset key={a.control} className="composition-assignment" data-control={a.control}>
                <legend>Control {a.control}</legend>
                {a.targets.map((t) => (
                  <div key={`${t.box}|${t.parameter}`} className="composition-target" data-box={t.box} data-param={t.parameter}>
                    <span className="composition-target-name">{t.box} · {t.parameter}</span>
                    <label>Scale <NumberField value={t.scale} label={`Scale ${a.control} ${t.box} ${t.parameter}`}
                      onChange={(v) => edit(setTarget(doc, a.control, t.box, t.parameter, { scale: v }))} /></label>
                    <label>Offset <NumberField value={t.offset} label={`Offset ${a.control} ${t.box} ${t.parameter}`}
                      onChange={(v) => edit(setTarget(doc, a.control, t.box, t.parameter, { offset: v }))} /></label>
                    <button type="button" aria-label={`Remove ${a.control} from ${t.box} ${t.parameter}`}
                      onClick={() => edit(unassign(doc, a.control, t.box, t.parameter))}>Remove</button>
                  </div>
                ))}
              </fieldset>
            ))}
            {!doc.assignments.length && <p className="note">No control is assigned yet.</p>}
            <div className="composition-assign-form">
              <select id="composition-assign-control" aria-label="Control" value={pick.control} onChange={(e) => setPick({ ...pick, control: e.target.value })}>
                {CONTROLS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select id="composition-assign-param" aria-label="Parameter" value={target} disabled={!free.length}
                onChange={(e) => setPick({ ...pick, target: e.target.value })}>
                {free.map((f) => <option key={f.key} value={f.key}>{f.text}</option>)}
              </select>
              <button type="button" id="composition-assign-add" disabled={!target} onClick={() => {
                const [box, parameter] = target.split('|');
                edit(assign(doc, pick.control, box, parameter));
              }}>Assign</button>
            </div>
          </section>
        </div>

        {errors.length > 0 && doc.chain.length > 0 && (
          <ul id="composition-problems" className="composition-problems">
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}

        {loggedIn && (
          <section className="composition-saved" id="composition-saved">
            <h3>My compositions</h3>
            {!saved.length && <p className="note">Nothing saved yet.</p>}
            <ul>
              {saved.map((c) => (
                <li key={c.id}><Link to={'/compose/' + c.id} data-id={c.id}>{c.name}</Link> <span className="note">{c.boxCount} fx</span></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};

export default CompositionPage;
