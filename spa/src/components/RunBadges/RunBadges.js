import React, { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { fetchRuns } from 'actions/deviceRuns';

const percent = n => (Math.round(n * 10) / 10) + '%';

// "Works on OWL-MIDI-1, 38% CPU" and its compiler, for one run (the latest per device and compiler).
export const badgeText = run => (run.result === 'works' ? 'Works on ' : 'Fails on ') + run.device
  + (run.result === 'works' && typeof run.cpu === 'number' ? ', ' + percent(run.cpu) + ' CPU' : '');

// What changed, for a rise after a compiler change.
export const changeText = change => {
  const parts = [];
  if (change.cpuDelta > 0) parts.push(`CPU rose from ${percent(change.from.cpu)} to ${percent(change.to.cpu)}`);
  if (change.memDelta > 0) parts.push(`memory rose from ${change.from.mem} to ${change.to.mem} bytes`);
  return `On ${change.device} ${parts.join(' and ')} after the compiler changed from ${change.from.compiler} to ${change.to.compiler}.`;
};

// The badges of a patch page: what users report about running it on their devices. Informative only; it never
// stops a patch being published.
export const RunBadgesView = ({ runs, changes }) => {
  if (!runs || !runs.length) return null;
  return (
    <div className="run-badges">
      { runs.map((run, i) => (
        <span key={i} className={'run-badge ' + run.result} title={run.note || ''}>
          <span className="run-badge-text">{badgeText(run)}</span>
          <span className="run-badge-compiler"> ({run.compiler})</span>
        </span>
      )) }
      { (changes || []).map((change, i) => <div key={i} className="run-note">{changeText(change)}</div>) }
    </div>
  );
};

RunBadgesView.propTypes = { runs: PropTypes.array, changes: PropTypes.array };

const RunBadges = ({ patch }) => {
  const [found, setFound] = useState(null);
  const id = patch && patch._id;
  useEffect(() => {
    let current = true;
    if (id) fetchRuns(id).then(answer => { if (current && answer.ok) setFound(answer); });
    return () => { current = false; };
  }, [id]);
  return found ? <RunBadgesView runs={found.runs} changes={found.changes} /> : null;
};

RunBadges.propTypes = { patch: PropTypes.object };

export default RunBadges;
