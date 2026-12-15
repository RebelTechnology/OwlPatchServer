import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import webAudio from 'lib/webAudio';
import apiRequest from 'utils/apiRequest';
import customHistory from '../../customHistory';
import {
  initialCompare, pickCompare, waitCompare, pauseCompare, compareLoaded, compareFailed, selectSide, toggleSide,
  connectCompare, loadComparePatch, loadCompareParameters, matchPatches
} from 'lib/compare';

const noop = () => {};

// The knobs and buttons of the second patch of an A/B compare, drawn by the same component as the first patch's,
// `Parameters` (PatchParameters). They reach only the second patch: not the first one, and not a connected
// device. They show whether the sound is on or off: with `instance` null (the sound is off, the patch is not running),
// a change is kept, and goes to the patch when it runs.
export const SideParameters = ({ instance, parameters, Parameters }) => {
  const [values, setValues] = useState(() => {
    const v = {};
    (parameters || []).forEach(p => {
      if (p && p.type === 'float') v[p.id] = Math.round(100 * (instance ? instance.getParameter(p.id) || 0 : 0.5));
    });
    return v;
  });
  // what the user set: kept across the patch stopping and starting, and sent when it starts
  const set = useRef({});
  useEffect(() => {
    if (!instance) return;
    (parameters || []).forEach(p => {
      if (p && set.current[p.id] !== undefined) instance.update(p.id, set.current[p.id]);
    });
  }, [instance, parameters]);
  return (
    <Parameters
      parameters={parameters || []}
      values={values}
      patchIsActive={!!instance}
      deviceIsConnected={false}
      ignoreDevice
      stopAudio={noop}
      onValueChange={(id, percent) => setValues(v => (v[id] === percent ? v : { ...v, [id]: percent }))}
      onSend={(p, value) => {
        const v = p.type === 'float' ? value / 100 : (value ? 1 : 0);
        set.current[p.id] = v;
        if (instance) instance.update(p.id, v);
      }} />
  );
};

SideParameters.propTypes = { instance: PropTypes.object, parameters: PropTypes.array, Parameters: PropTypes.elementType.isRequired };

const typingIn = el => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

// The search for a patch to compare with (or, for side A, to compare instead of this one).
const Picker = ({ list, listError, exceptSeoName, loading, onPick, onCancel, label }) => {
  const [text, setText] = useState('');
  const matches = matchPatches(list, text, exceptSeoName);
  return (
    <div className="compare-picker">
      <input className="compare-search" type="search" placeholder="Search patches by name" aria-label={label}
        value={text} disabled={loading} onChange={e => setText(e.target.value)} />
      { onCancel && <button type="button" className="compare-cancel link-button" onClick={onCancel}>Cancel</button> }
      { listError && <p className="compare-message error" role="alert">{listError}</p> }
      { !loading && matches.length > 0 && (
        <ul className="compare-results">
          { matches.map(p => (
            <li key={p.seoName}>
              <button type="button" className="compare-result" data-seo-name={p.seoName} onClick={() => onPick(p)}>{p.name}</button>
            </li>
          ))}
        </ul>
      )}
      { !loading && list && text && matches.length === 0 && <p className="compare-message">No patch matches.</p> }
    </div>
  );
};

Picker.propTypes = {
  list: PropTypes.array, listError: PropTypes.string, exceptSeoName: PropTypes.string, loading: PropTypes.bool,
  onPick: PropTypes.func, onCancel: PropTypes.func, label: PropTypes.string
};

// The page a Change on side A goes to: the chosen patch's Compare tab, still comparing with the second patch.
export const compareTabPath = (seoName, compare) => {
  const query = compare && compare.other
    ? '?cmp=' + encodeURIComponent(compare.other.seoName) + '&side=' + (compare.side === 'B' ? 'b' : 'a') : '';
  return '/patch/' + encodeURIComponent(seoName) + query + '#Compare';
};

// A/B compare, on the Compare tab. Two sides, each with a title: the side's letter (a button, pressed for
// the side that is heard), the patch's name and a Change link that picks another patch. A click on a title hears that
// side. Side A has the first patch's controls (`sideA`, the page's own); side B picks its patch, whether or not the sound
// is on, and runs it once the sound is on. B on the keyboard switches sides too.
const Compare = ({
  instance, patch, soundOn, sideA, initial, onChange, Parameters,
  request = apiRequest, createInstance = options => webAudio.initPatchAudio(options), navigate = path => customHistory.push(path)
}) => {
  const [cmp, setCmp] = useState(() => (initial && initial.seoName
    ? waitCompare(initialCompare(), { seoName: initial.seoName, name: initial.name || initial.seoName }, initial.side)
    : initialCompare()));
  const cmpRef = useRef(cmp);
  const bRef = useRef(null);
  const mixRef = useRef(null);
  const token = useRef(0);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const [picking, setPicking] = useState(null);
  const [list, setList] = useState(null);
  const [listError, setListError] = useState('');

  const update = useCallback(fn => {
    const next = fn(cmpRef.current);
    if (next === cmpRef.current) return;
    cmpRef.current = next;
    setCmp(next);
    if (onChange) onChange(next, bRef.current);
  }, [onChange]);

  const teardown = useCallback(() => {
    token.current++;
    if (mixRef.current) { mixRef.current.dispose(); mixRef.current = null; }
    if (bRef.current) { bRef.current.close(); bRef.current = null; }
    delete globalThis.__owlCompare;
  }, []);

  // Loads and starts the second patch; the sound must be on.
  const start = useCallback((summary, side) => {
    if (!instance || !soundRef.current) return;
    const wasActive = !!mixRef.current;
    teardown();
    if (wasActive) instance.connectToOutput({ outputs: patch.outputs });
    const mine = ++token.current;
    update(s => pickCompare(s, summary, side));
    const seoName = summary.seoName;
    let b = null;
    loadComparePatch(seoName, request)
      .then(({ patch: other, source }) => {
        if (mine !== token.current) return null;
        b = createInstance({ source, expose: false });
        return b.ready.then(() => {
          if (mine !== token.current) { b.close(); return; }
          bRef.current = b;
          mixRef.current = connectCompare(instance, b, { outputsA: patch.outputs, outputsB: other.outputs, side: cmpRef.current.side });
          globalThis.__owlCompare = {
            a: instance, b,
            gains: () => ({ A: mixRef.current.gains.A.gain.value, B: mixRef.current.gains.B.gain.value })
          };
          update(s => compareLoaded(s, seoName, { _id: other._id, name: other.name, parameters: other.parameters }));
        });
      })
      .catch(err => {
        if (b) b.close();
        if (mine !== token.current) return;
        console.warn('compare: ' + (err && err.message));
        update(s => compareFailed(s, seoName, err && err.message));
      });
  }, [instance, patch, request, createInstance, teardown, update]);

  // A second patch picked for side B: it runs now when the sound is on, else when it is turned on.
  const pickB = useCallback(summary => {
    setPicking(null);
    const side = cmpRef.current.side;
    if (instance && soundRef.current) {
      start(summary, side);
    } else {
      update(s => waitCompare(s, summary, side));
    }
  }, [instance, start, update]);

  // Another patch picked for side A: its own Compare tab, comparing with the same second patch.
  const pickA = useCallback(summary => {
    setPicking(null);
    navigate(compareTabPath(summary.seoName, cmpRef.current));
  }, [navigate]);

  const select = useCallback(side => {
    update(s => selectSide(s, side));
    if (mixRef.current) mixRef.current.select(cmpRef.current.side);
  }, [update]);

  const toggle = useCallback(() => {
    update(toggleSide);
    if (mixRef.current) mixRef.current.select(cmpRef.current.side);
  }, [update]);

  // The patch list for the picker.
  useEffect(() => {
    if (list || listError) return undefined;
    let live = true;
    request('/patches')
      .then(res => res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status)))
      .then(json => { if (live) setList((json && json.result) || []); })
      .catch(() => { if (live) setListError('The list of patches could not be loaded.'); });
    return () => { live = false; };
  }, [list, listError, request]);

  // The second patch's controls, known as soon as it is chosen: from its details while it does not run.
  const otherSeoName = cmp.other ? cmp.other.seoName : null;
  const [details, setDetails] = useState(null);
  useEffect(() => {
    if (!otherSeoName) return undefined;
    let live = true;
    loadCompareParameters(otherSeoName, request)
      .then(parameters => { if (live) setDetails({ seoName: otherSeoName, parameters }); })
      .catch(() => {});
    return () => { live = false; };
  }, [otherSeoName, request]);
  const otherParameters = cmp.other && cmp.other.parameters
    ? cmp.other.parameters : (details && details.seoName === otherSeoName ? details.parameters : null);

  // A second patch chosen with the sound off (or by a shared link) starts once the sound is on.
  useEffect(() => {
    if (soundOn && instance && cmp.status === 'waiting') start(cmp.other, cmp.side);
  }, [soundOn, instance, cmp, start]);

  // Stopping the sound stops the second patch; it stays chosen.
  useEffect(() => {
    if (!soundOn && (cmpRef.current.status === 'active' || cmpRef.current.status === 'loading')) {
      teardown();
      update(pauseCompare);
    }
  }, [soundOn, teardown, update]);

  const hasOther = !!cmp.other;
  useEffect(() => {
    if (!hasOther) return undefined;
    const onKey = e => {
      if (e.code !== 'KeyB' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hasOther, toggle]);

  // Undone before the page's componentDidUpdate, which connects the first patch to the speakers again when the Compare
  // tab is left for the Play tab: a passive effect would run after it and disconnect the first patch.
  useLayoutEffect(() => teardown, [teardown]);

  const status = cmp.status;
  const active = status === 'active';
  const heard = cmp.side;
  const nameA = patch.name || patch.seoName;
  const nameB = cmp.other ? cmp.other.name : '';
  const pickingB = picking === 'B' || (!hasOther && status !== 'loading');

  const title = (side, name, onChangeClick) => (
    <h3 className={'compare-side-title' + (heard === side && hasOther ? ' heard' : '')} onClick={() => select(side)}
      title={'Hear ' + side}>
      <button type="button" className={'compare-pick compare-pick-' + side.toLowerCase() + (heard === side ? ' selected' : '')}
        aria-pressed={heard === side} aria-label={'Hear ' + side + (name ? ': ' + name : '')}
        onClick={e => { e.stopPropagation(); select(side); }}>{side}</button>
      {' '}<span className="compare-side-name">{name}</span>
      {' '}<button type="button" className={'compare-change link-button compare-change-' + side.toLowerCase()}
        onClick={e => { e.stopPropagation(); onChangeClick(); }}>{name ? 'Change' : 'Choose'}</button>
    </h3>
  );

  // The first patch's controls stay at one place in the tree whatever the second side does: PatchParameters stops
  // the sound when it unmounts.
  return (
    <div className={'compare' + (active ? ' compare-active' : '')} data-side={hasOther ? heard : undefined} data-status={status}>
      <p className="compare-note">
        Both patches run on the same audio input and MIDI. Click a title, or press B, to switch.
        { active && <span className="compare-output" role="status"> Output: {heard} ({heard === 'A' ? nameA : nameB})</span> }
      </p>
      <div className="compare-sides">
        <div className={'compare-side compare-side-a ' + (heard === 'A' ? 'heard' : 'muted')} data-side="A">
          { title('A', nameA, () => setPicking(picking === 'A' ? null : 'A')) }
          { picking === 'A' && (
            <Picker list={list} listError={listError} exceptSeoName={patch.seoName} label="Search a patch for side A"
              onPick={pickA} onCancel={() => setPicking(null)} />
          )}
          {sideA}
        </div>
        <div className={'compare-side compare-side-b ' + (heard === 'B' ? 'heard' : 'muted')} data-side="B">
          { title('B', nameB, () => setPicking(picking === 'B' ? null : 'B')) }
          { pickingB && (
            <Picker list={list} listError={listError} exceptSeoName={patch.seoName} loading={status === 'loading'}
              label="Search patches to compare with" onPick={pickB} onCancel={hasOther ? () => setPicking(null) : null} />
          )}
          { status === 'waiting' && !soundOn && (
            <p className="compare-message compare-pending">Turn SOUND on to hear {nameB} (side {heard} is heard).</p>
          )}
          { status === 'loading' && <p className="compare-message compare-loading" role="status">Loading {nameB} ...</p> }
          { cmp.message && <p className="compare-message error compare-error" role="alert">{cmp.message} The first patch is still playing.</p> }
          { hasOther && otherParameters && (
            <SideParameters key={cmp.other.seoName} instance={active ? bRef.current : null} parameters={otherParameters} Parameters={Parameters} />
          )}
        </div>
      </div>
    </div>
  );
};

Compare.propTypes = {
  instance: PropTypes.object,
  patch: PropTypes.object,
  soundOn: PropTypes.bool,
  sideA: PropTypes.node,
  initial: PropTypes.shape({ seoName: PropTypes.string, side: PropTypes.string, name: PropTypes.string }),
  onChange: PropTypes.func,
  Parameters: PropTypes.elementType,
  request: PropTypes.func,
  createInstance: PropTypes.func,
  navigate: PropTypes.func
};

export default Compare;
