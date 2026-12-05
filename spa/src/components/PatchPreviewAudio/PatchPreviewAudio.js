import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { removePreviewAudio } from 'actions/previewAudio';

// The preview audio of a patch: the clip its author recorded on the Play tab and kept (DEL15). Shown on the About
// tab for everybody; the author or an admin can remove it.
export const PatchPreviewAudio = ({ url, canEdit, patchId, onRemoved, remove = removePreviewAudio }) => {
  const [message, setMessage] = useState('');
  if (!url) return null;
  return (
    <div className="patch-preview-audio">
      <div className="patch-preview-audio-title">Preview</div>
      <audio className="patch-preview-audio-player" controls preload="none" src={url} />
      { canEdit && (
        <button className="patch-preview-audio-remove" onClick={() => {
          remove(patchId).then(answer => {
            if (answer.ok) { if (onRemoved) onRemoved(); } else setMessage(answer.message);
          });
        }}>Remove preview</button>
      )}
      { message && <span className="record-message error">{message}</span> }
    </div>
  );
};

PatchPreviewAudio.propTypes = {
  url: PropTypes.string,
  canEdit: PropTypes.bool,
  patchId: PropTypes.string,
  onRemoved: PropTypes.func,
  remove: PropTypes.func
};

export default PatchPreviewAudio;
