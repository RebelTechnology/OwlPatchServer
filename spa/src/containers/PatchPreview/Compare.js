import React, { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import webAudio from 'lib/webAudio';
import apiRequest from 'utils/apiRequest';
import {
  initialCompare, pickCompare, compareLoaded, compareFailed, selectSide, toggleSide, leaveCompare,
  connectCompare, loadComparePatch, matchPatches
} from 'lib/compare';

// The knobs and buttons of the second patch of an A/B compare. The first patch keeps the Play tab's own controls.
export const SideParameters = ({ instance, parameters }) => {
  const list = (parameters || []).filter(p => p && p.io !== 'output' && (p.type === 'float' || p.type === 'bool'))
    .sort((x, y) => x.id - y.id);
  const [values, setValues] = useState(() => {
    const v = {};
    list.forEach(p => { v[p.id] = p.type === 'float' ? Math.round(100 * (instance.getParameter(p.id) || 0)) : 0; });
    return v;
  });
  const set = (p, value) => {
    setValues(v => ({ ...v, [p.id]: value }));
    instance.update(p.id, p.type === 'float' ? value / 100 : (value ? 1 : 0));
  };
  if (!list.length) return <p className="compare-no-parameters">This patch has no parameters.</p>;
  return (
    <div className="compare-parameters">
      { list.map(p => p.type === 'float' ? (
        <label key={p.id} className="compare-parameter">
          <span className="compare-parameter-name">{p.name}</span>
          <input type="range" min="0" max="100" value={values[p.id]} aria-label={p.name}
            onChange={e => set(p, Number(e.target.value))} />
          <span className="compare-parameter-value">{values[p.id]}</span>
        </label>
      ) : (
        <button key={p.id} className="compare-parameter compare-button" aria-pressed={!!values[p.id]}
          onMouseDown={() => set(p, 1)} onMouseUp={() => set(p, 0)} onMouseLeave={() => values[p.id] && set(p, 0)}>
          {p.name}
        </button>
      ))}
    </div>
  );
};

SideParameters.propTypes = { instance: PropTypes.object, parameters: PropTypes.array };

const typingIn = el => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

// A/B compare, on the Compare tab. Renders the first patch's controls (`sideA`) as the page does without it, and below
// them the picker for the second patch; once that is loaded, two sides with a switch. Only offered while sound is on.
const Compare = ({
  instance, patch, soundOn, sideA, initial, onChange,
  request = apiRequest, createInstance = options => webAudio.initPatchAudio(options)
}) => {
  const [cmp, setCmp] = useState(initialCompare);
  const cmpRef = useRef(cmp);
  const bRef = useRef(null);
  const mixRef = useRef(null);
  const token = useRef(0);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const initialUsed = useRef(false);
  const [text, setText] = useState('');
  const [list, setList] = useState(null);
  const [listError, setListError] = useState('');

  const update = useCallback(fn => {
    const next = fn(cmpRef.current);
    if (next === cmpRef.current) return;
    cmpRef.current = next;
    setCmp(next);
    if (onChange) onChange(next);
  }, [onChange]);

  const teardown = useCallback(() => {
    token.current++;
    if (mixRef.current) { mixRef.current.dispose(); mixRef.current = null; }
    if (bRef.current) { bRef.current.close(); bRef.current = null; }
    delete globalThis.__owlCompare;
  }, []);

  const leave = useCallback(() => {
    const wasActive = !!mixRef.current;
    teardown();
    update(leaveCompare);
    if (wasActive && soundRef.current && instance) instance.connectToOutput({ outputs: patch.outputs });
  }, [teardown, update, instance, patch]);

  const pick = useCallback((summary, side) => {
    if (!instance || !soundRef.current) return;
    teardown();
    const mine = ++token.current;
    update(() => pickCompare(cmpRef.current, summary, side));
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

  const select = useCallback(side => {
    update(s => selectSide(s, side));
    if (mixRef.current) mixRef.current.select(cmpRef.current.side);
  }, [update]);

  const toggle = useCallback(() => {
    update(toggleSide);
    if (mixRef.current) mixRef.current.select(cmpRef.current.side);
  }, [update]);

  // The patch list for the picker, once the sound is on.
  useEffect(() => {
    if (!soundOn || list || listError) return;
    let live = true;
    request('/patches')
      .then(res => res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status)))
      .then(json => { if (live) setList((json && json.result) || []); })
      .catch(() => { if (live) setListError('The list of patches could not be loaded.'); });
    return () => { live = false; };
  }, [soundOn, list, listError, request]);

  // The second patch of a shared link starts once the sound is on.
  useEffect(() => {
    if (initial && !initialUsed.current && soundOn && instance) {
      initialUsed.current = true;
      pick({ seoName: initial.seoName, name: initial.seoName }, initial.side);
    }
  }, [initial, soundOn, instance, pick]);

  // Stopping the sound ends the compare.
  useEffect(() => {
    if (!soundOn && cmpRef.current.status !== 'off') leave();
  }, [soundOn, leave]);

  const status = cmp.status;
  useEffect(() => {
    if (status !== 'active') return undefined;
    const onKey = e => {
      if (e.code !== 'KeyB' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [status, toggle]);

  useEffect(() => teardown, [teardown]);

  const active = status === 'active';
  const nameA = patch.name || patch.seoName;
  const nameB = cmp.other ? cmp.other.name : '';
  const heard = cmp.side;

  const indicator = side => (
    <span className={'compare-indicator ' + (heard === side ? 'heard' : 'muted')}>{heard === side ? 'Heard' : 'Muted'}</span>
  );

  const matches = active ? [] : matchPatches(list, text, patch.seoName);
  // The first patch's controls stay at one place in the tree whether or not a compare runs: PatchParameters stops
  // the sound when it unmounts.
  return (
    <div className={'compare' + (active ? ' compare-active' : '')} data-side={active ? heard : undefined}>
      { active && (
        <div className="compare-bar">
          <strong className="compare-title">Comparing</strong>
          <div className="compare-switch" role="group" aria-label="Which patch is heard">
            <button className={'compare-pick-a' + (heard === 'A' ? ' selected' : '')} aria-pressed={heard === 'A'}
              onClick={() => select('A')}>A</button>
            <button className={'compare-pick-b' + (heard === 'B' ? ' selected' : '')} aria-pressed={heard === 'B'}
              onClick={() => select('B')}>B</button>
          </div>
          <span className="compare-output" role="status">Output: {heard} ({heard === 'A' ? nameA : nameB})</span>
          <span className="compare-hint">Press B to switch</span>
          <button className="compare-leave" onClick={leave}>Leave compare</button>
        </div>
      )}
      { active && <p className="compare-note">Both patches run on the same audio input and MIDI. Recording a clip is off while comparing.</p> }
      <div className={active ? 'compare-sides' : 'compare-single'}>
        <div className={active ? 'compare-side compare-side-a ' + (heard === 'A' ? 'heard' : 'muted') : 'compare-single-a'} data-side="A">
          { active && <h3><span className="compare-side-label">A</span> <span className="compare-side-name">{nameA}</span> {indicator('A')}</h3> }
          {sideA}
        </div>
        { active && (
          <div className={'compare-side compare-side-b ' + (heard === 'B' ? 'heard' : 'muted')} data-side="B">
            <h3><span className="compare-side-label">B</span> <span className="compare-side-name">{nameB}</span> {indicator('B')}</h3>
            { bRef.current && <SideParameters instance={bRef.current} parameters={cmp.other.parameters} /> }
          </div>
        )}
      </div>
      { !active && (
        <div className="compare-picker">
          <h3 className="compare-heading">Compare with another patch</h3>
          { !soundOn && !initial && <p className="compare-message">Turn SOUND on to compare this patch with another.</p> }
          { !soundOn && initial && (
            <p className="compare-message compare-pending">This link compares with {initial.seoName} (side {initial.side}). Turn SOUND on to start.</p>
          )}
          { soundOn && (
            <div>
              <input className="compare-search" type="search" placeholder="Search patches by name" aria-label="Search patches to compare with"
                value={text} disabled={status === 'loading'} onChange={e => setText(e.target.value)} />
              { listError && <p className="compare-message error" role="alert">{listError}</p> }
              { status !== 'loading' && matches.length > 0 && (
                <ul className="compare-results">
                  { matches.map(p => (
                    <li key={p.seoName}>
                      <button className="compare-result" data-seo-name={p.seoName} onClick={() => pick(p, 'A')}>{p.name}</button>
                    </li>
                  ))}
                </ul>
              )}
              { status !== 'loading' && list && text && matches.length === 0 && <p className="compare-message">No patch matches.</p> }
            </div>
          )}
          { status === 'loading' && <p className="compare-message compare-loading" role="status">Loading {cmp.other.name} ...</p> }
          { cmp.message && <p className="compare-message error compare-error" role="alert">{cmp.message} The first patch is still playing.</p> }
        </div>
      )}
    </div>
  );
};

Compare.propTypes = {
  instance: PropTypes.object,
  patch: PropTypes.object,
  soundOn: PropTypes.bool,
  sideA: PropTypes.node,
  initial: PropTypes.shape({ seoName: PropTypes.string, side: PropTypes.string }),
  onChange: PropTypes.func,
  request: PropTypes.func,
  createInstance: PropTypes.func
};

export default Compare;
