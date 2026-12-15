import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { postRun } from 'actions/deviceRuns';
import { devicePlatform } from 'lib/devicePlatform';

// The run to report for the target device: what the device says about itself, with CPU and memory from its
// last status message (owlState `usage`) when it sent one.
export const buildRun = (patch, owlState, result, note) => {
  const target = (owlState.connections || []).find(c => c.id === owlState.targetId);
  const platform = devicePlatform(owlState) || 'OWL2';
  const run = { patchId: patch._id, platform, device: (target && target.name) || 'OWL', result };
  if (owlState.firmWareVersion) run.firmware = owlState.firmWareVersion;
  if (owlState.usage) {
    run.cpu = Math.min(100, owlState.usage.cpu);
    run.mem = owlState.usage.mem;
  }
  if (note && note.trim()) run.note = note.trim();
  return run;
};

// On the Play tab, at the bottom of the device's block: once the user has tried this patch on the target device
// (Load or Store), a signed-in user says whether it works or fails on it.
export const ReportRun = ({ patch, owlState, loggedIn, report = postRun }) => {
  const [note, setNote] = useState('');
  const [state, setState] = useState(null); // null, 'sending', { ok, message }
  if (!loggedIn || !patch || !owlState || !owlState.isConnected) return null;
  if (owlState.triedPatchId !== patch._id || owlState.triedTargetId !== owlState.targetId) return null;
  const platform = devicePlatform(owlState) || 'OWL2';
  const hasBuild = !!(patch.builds && patch.builds[platform]);

  const send = result => {
    setState('sending');
    report(buildRun(patch, owlState, result, note)).then(answer => {
      setState(answer.ok ? { ok: true, message: 'Thanks, your report is saved.' } : { ok: false, message: answer.message });
      if (answer.ok) setNote('');
    });
  };

  return (
    <div className="report-run">
      <div className="report-run-title">Does this patch run on your device?</div>
      <input
        className="report-run-note"
        type="text"
        maxLength={500}
        placeholder="Note (optional)"
        value={note}
        onChange={e => setNote(e.target.value)} />
      <button className="report-works" style={{ marginRight: 8 }} disabled={!hasBuild || state === 'sending'} onClick={() => send('works')}>Works</button>
      <button className="report-fails" style={{ marginRight: 8 }} disabled={!hasBuild || state === 'sending'} onClick={() => send('fails')}>Fails</button>
      { !hasBuild && <div className="report-run-message">There is no {platform} build of this patch to report on.</div> }
      { state && state !== 'sending' && <div className={'report-run-message ' + (state.ok ? 'ok' : 'error')}>{state.message}</div> }
    </div>
  );
};

ReportRun.propTypes = {
  patch: PropTypes.object,
  owlState: PropTypes.object,
  loggedIn: PropTypes.bool,
  report: PropTypes.func
};

const mapStateToProps = ({ owlState, currentUser }) => ({ owlState, loggedIn: !!(currentUser && currentUser.loggedIn) });

export default connect(mapStateToProps)(ReportRun);
