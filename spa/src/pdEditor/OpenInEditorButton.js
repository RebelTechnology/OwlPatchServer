import React from 'react';
import { useNavigate } from 'react-router-dom';
import { editorKindOf, editorPath } from './eligibility';

// "Open in editor" for a patch the Pd editor route opens (pd, heavy, pdlang). Renders nothing for
// other patches. It imports nothing of the editor: the route loads that lazily.
export default function OpenInEditorButton({ patch }) {
  const navigate = useNavigate();
  if (!patch || !patch.seoName || editorKindOf(patch) === null) {
    return null;
  }
  return (
    <div className="patch-preview-buttons open-in-editor">
      <button type="button" onClick={() => navigate(editorPath(patch))}>Open in editor</button>
    </div>
  );
}
