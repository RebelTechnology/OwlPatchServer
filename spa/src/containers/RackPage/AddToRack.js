import React from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';

// The patch page's Add to rack (issue117): it queues the patch for the Rack page and opens /rack with no hash, so
// the page restores the rack kept in this tab (issue115) and then adds the queued patch with its own search's Add
// (RackPage.addPatch: on its default device, D195; Generic never the default, PH11). The queue is one patch, in
// the tab's sessionStorage (a copy in memory when refused), taken once by the next Rack page mounted: a reload of
// /rack after it does not add it again.

const ADD_KEY = 'owl-rack:add';
let queued = null; // when sessionStorage cannot be used

/** Queue a library patch ({ _id, seoName, name }) for the next Rack page to add. */
export function queueRackAdd(patch) {
  const p = { _id: patch._id, seoName: patch.seoName, name: patch.name };
  queued = p;
  try { window.sessionStorage.setItem(ADD_KEY, JSON.stringify(p)); } catch (err) { /* refused: kept in memory */ }
}

/** The queued patch, removed from the queue; null when none. */
export function takeRackAdd() {
  let p = queued;
  queued = null;
  try {
    const text = window.sessionStorage.getItem(ADD_KEY);
    window.sessionStorage.removeItem(ADD_KEY);
    if (text) p = JSON.parse(text);
  } catch (err) { /* refused or not JSON: the copy in memory */ }
  return p && typeof p._id === 'string' && typeof p.seoName === 'string' ? p : null;
}

/** The About tab's button: queue the patch and open the rack. Off (with its reason) when it has no web build. */
export default function AddToRack({ patch }) {
  const navigate = useNavigate();
  const off = !patch.jsAvailable;
  return (
    <div className="patch-stats add-to-rack">
      <div className="patch-stats-row">
        <span className="parameter-label">Rack</span>
        <span className="parameter-value">
          <button type="button" className="btn-small add-to-rack-button" disabled={off}
            title={off ? 'This patch has no web build, which the rack plays' : 'Add this patch to the Rack page, after its devices'}
            onClick={() => { queueRackAdd(patch); navigate('/rack'); }}>Add to rack</button>
          {off ? <span className="note"> No web build</span> : null}
        </span>
      </div>
    </div>
  );
}

AddToRack.propTypes = {
  patch: PropTypes.object.isRequired,
};
