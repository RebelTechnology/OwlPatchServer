import React from 'react';
import { useNavigate } from 'react-router-dom';
import { editorKindOf, editorPath } from './eligibility';
import { UNSAVED_WARNING } from './sourceTab';

// "Open in editor" for a patch the Pd editor route opens (pd, heavy, pdlang). Renders nothing for
// other patches. It imports nothing of the editor: the route loads that lazily. `unsaved`: the Source
// tab's editor has unsaved edits, which leaving the patch page drops, so it asks first.
export default function OpenInEditorButton({ patch, unsaved = false }) {
  const navigate = useNavigate();
  if (!patch || !patch.seoName || editorKindOf(patch) === null) {
    return null;
  }
  const onClick = () => {
    if (unsaved && !window.confirm(UNSAVED_WARNING)) {
      return;
    }
    navigate(editorPath(patch));
  };
  return (
    <div className="patch-preview-buttons open-in-editor">
      <button type="button" onClick={onClick}>Open in editor</button>
    </div>
  );
}
