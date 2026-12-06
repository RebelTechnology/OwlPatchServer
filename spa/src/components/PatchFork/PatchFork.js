import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { apiRequest } from 'utils';
import customHistory from '../../customHistory';
import { authorPath } from '../../lib/authorPath';

// Fork (DEL16): the Fork button for a signed-in user, the fork count of a patch, and for a fork the link back to
// the original with its author. Anonymous users see the count and the link, not the button. The page passes `showButton` only on the Code tab
// (issue121); the count and the link show on every tab.
//
// `patch.forkCount` and `patch.forkOf` come from GET /patch (docs/api.md). Forking POSTs /patch/:id/fork and opens
// the copy, which is private and owned by the user; its OWL2 build starts on the server.
const forkPatch = (patch, navigate) => apiRequest('/patch/' + patch._id + '/fork', { method: 'POST' })
  .then(response => response.json().then(json => {
    if (response.status >= 400 || !json.success) {
      throw new Error(json.message || 'Could not fork the patch.');
    }
    return json;
  }))
  .then(json => navigate('/patch/' + json.seoName));

const PatchFork = ({ patch, signedIn, showButton = true, fork = forkPatch, navigate = path => customHistory.push(path) }) => {
  const [ busy, setBusy ] = useState(false);
  const [ error, setError ] = useState(null);
  if (!patch || !patch._id) {
    return null;
  }
  const { forkOf, forkCount = 0 } = patch;
  const onClick = e => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    fork(patch, navigate).catch(err => {
      setError(err.message);
      setBusy(false);
    });
  };
  const authorName = forkOf && forkOf.author && forkOf.author.name;
  return (
    <div id="patch-fork" className="patch-fork" style={{ color: '#fff', textAlign: 'left', fontSize: '14px', margin: '8px 10px' }}>
      {signedIn && showButton && (
        <button type="button" id="fork-button" className="fork-button" title="Make a private copy of this patch in your account"
                disabled={busy} onClick={onClick} style={{ marginRight: '10px' }}>
          {busy ? 'Forking...' : 'Fork'}
        </button>
      )}
      <span id="fork-count" className="fork-count" data-count={forkCount}>
        {forkCount === 1 ? '1 fork' : forkCount + ' forks'}
      </span>
      {forkOf && (
        <span id="fork-of" className="fork-of" style={{ marginLeft: '10px' }}>
          Forked from {forkOf.deleted ? <span className="fork-of-deleted">{forkOf.name}</span> : <Link to={'/patch/' + forkOf.seoName}>{forkOf.name}</Link>}
          {authorName && <span> by <Link className="fork-of-author" to={authorPath(authorName)}>{authorName}</Link></span>}
        </span>
      )}
      {error && <div className="fork-error" role="alert" style={{ color: '#f88' }}>{error}</div>}
    </div>
  );
};

PatchFork.propTypes = {
  patch: PropTypes.object,
  signedIn: PropTypes.bool,
  showButton: PropTypes.bool,
  fork: PropTypes.func,
  navigate: PropTypes.func
};

export default PatchFork;
export { forkPatch };
