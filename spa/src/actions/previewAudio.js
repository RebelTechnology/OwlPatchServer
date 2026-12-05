import { apiRequest } from 'utils';

// The patch's preview audio (POST and DELETE /patch/:id/preview-audio; docs/api.md). Each resolves to
// { ok: true, ... } or { ok: false, message }; neither throws.
const call = (patchId, options, pick) =>
  apiRequest('/patch/' + encodeURIComponent(patchId) + '/preview-audio', options)
    .then(response => response.json().then(json => {
      if (response.status >= 400 || json.success === false) {
        return { ok: false, message: json.message || 'The request failed.' };
      }
      return Object.assign({ ok: true }, pick(json));
    }))
    .catch(() => ({ ok: false, message: 'The request failed.' }));

// Keeps a recorded clip (a Blob) as the preview of the patch: { ok, previewAudioUrl }.
export const keepPreviewAudio = (patchId, blob) => {
  const data = new FormData();
  data.append('audio', blob, 'clip');
  return call(patchId, { method: 'POST', body: data }, json => ({ previewAudioUrl: json.previewAudioUrl }));
};

export const removePreviewAudio = patchId => call(patchId, { method: 'DELETE' }, () => ({}));
