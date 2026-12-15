import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { apiRequest } from 'utils';
import customHistory from '../../customHistory';
import { authorPath } from '../../lib/authorPath';

// Fork: the fork count of a patch, and for a fork the link back to the original with its author, on every tab.
// The Fork button itself (ForkButton, for a signed-in user) is in the Code tab's button row, between COMPILE and
// NIGHT; `showButton` puts it here instead.
//
// `patch.forkCount` and `patch.forkOf` come from GET /patch (docs/api.md). Forking POSTs /patch/:id/fork and opens
// the copy on its Code tab. The copy is private and owned by the user; it is not built until its owner presses COMPILE.
const forkPatch = (patch, navigate) => apiRequest('/patch/' + patch._id + '/fork', { method: 'POST' })
  .then(response => response.json().then(json => {
    if (response.status >= 400 || !json.success) {
      throw new Error(json.message || 'Could not fork the patch.');
    }
    return json;
  }))
  .then(json => navigate('/patch/' + json.seoName + '#Code'));

// Asked before forking (window.confirm, like Delete patch).
export const forkQuestion = patch => 'Fork "' + ((patch && patch.name) || 'this patch') + '"?\n\n'
  + 'This makes a private copy of the patch in your account, with its source files, description and parameters. '
  + 'You can then edit, compile and publish your copy. The original is not changed.';

// The Fork button, with the reason when a fork fails. `className` styles it (the Code tab's row uses btn-large).
export const ForkButton = ({ patch, className = 'fork-button', fork = forkPatch, navigate = path => customHistory.push(path), style,
  confirm = message => window.confirm(message) }) => {
  const [ busy, setBusy ] = useState(false);
  const [ error, setError ] = useState(null);
  const onClick = e => {
    e.preventDefault();
    if (!confirm(forkQuestion(patch))) {
      return;
    }
    setBusy(true);
    setError(null);
    fork(patch, navigate).catch(err => {
      setError(err.message);
      setBusy(false);
    });
  };
  return (
    <>
      <button type="button" id="fork-button" className={className} title="Make a private copy of this patch in your account"
              disabled={busy} onClick={onClick} style={style}>
        {busy ? 'FORKING...' : 'FORK'}
      </button>
      {error && <span className="fork-error" role="alert" style={{ color: '#f88', marginRight: '10px' }}>{error}</span>}
    </>
  );
};

ForkButton.propTypes = {
  patch: PropTypes.object,
  className: PropTypes.string,
  fork: PropTypes.func,
  navigate: PropTypes.func,
  style: PropTypes.object,
  confirm: PropTypes.func
};

const PatchFork = ({ patch, signedIn, showButton = false, fork, navigate }) => {
  if (!patch || !patch._id) {
    return null;
  }
  const { forkOf, forkCount = 0 } = patch;
  const authorName = forkOf && forkOf.author && forkOf.author.name;
  return (
    <div id="patch-fork" className="patch-fork" style={{ color: '#fff', textAlign: 'left', fontSize: '14px', margin: '8px 10px' }}>
      {signedIn && showButton && (
        <ForkButton patch={patch} fork={fork} navigate={navigate} style={{ marginRight: '10px' }} />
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
