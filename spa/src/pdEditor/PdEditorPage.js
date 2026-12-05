import React, { useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, Navigate, useParams } from 'react-router-dom';
import fetchPatchDetails from '../actions/fetchPatchDetails';
import { createPdEditorHost } from './host';
import { editorKindOf } from './eligibility';
import PdEditorPanel from './PdEditorPanel';

// The editor page (docs/pd-editor-route.md, section 3), loaded lazily by the route
// /patch/:patchSeoName/editor. A patch that is not an editor kind goes back to the patch page; the
// editor itself, its Save and Compile row and their rules are PdEditorPanel's, shared with the patch
// page's Source tab.
export default function PdEditorPage({ hostFactory = createPdEditorHost }) {
  const { patchSeoName } = useParams();
  const dispatch = useDispatch();
  const patch = useSelector((state) => state.patchDetails.patches[patchSeoName]);
  const requested = useRef(null);

  useEffect(() => {
    if (patchSeoName && !patch && requested.current !== patchSeoName) {
      requested.current = patchSeoName;
      dispatch(fetchPatchDetails(patchSeoName));
    }
  }, [patchSeoName, patch, dispatch]);

  const kind = patch ? editorKindOf(patch) : undefined;

  if (kind === null) {
    return <Navigate to={'/patch/' + patchSeoName} replace />;
  }

  const back = <Link to={'/patch/' + patchSeoName}>Back to the patch page</Link>;

  return (
    <div className="wrapper flexbox">
      <div className="content-container">
        <div className="patch-library pd-editor-page">
          <h5>{patch ? patch.name : patchSeoName}</h5>
          {!kind && <p>Loading the editor…</p>}
          {kind && (
            <PdEditorPanel
              patch={patch}
              kind={kind}
              hostFactory={hostFactory}
              returnTo={'/patch/' + patchSeoName + '/editor'}
              controls={
                <span className="pd-editor-back">
                  {kind === 'pd' && (
                    <span className="pd-editor-note">Device builds and loading to a device stay on the patch page. </span>
                  )}
                  {back}
                </span>
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
