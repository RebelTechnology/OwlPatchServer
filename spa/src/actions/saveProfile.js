import { apiRequest } from 'utils';

// The author profile on My Patches: blurb, website, SoundCloud and Bandcamp links (PUT /users/:id/profile), avatar (POST or DELETE
// /users/:id/avatar). Each resolves to { ok: true } or { ok: false, message }, and on success puts the
// profile the API answered in `currentUser`.
const MAX_AVATAR_BYTES = 200000;
const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const request = (dispatch, path, options) => {
  return apiRequest(path, options)
    .then(response => response.json().then(json => {
      if (response.status >= 400 || json.success === false) {
        return { ok: false, message: json.message || 'The profile could not be saved.', field: json.field };
      }
      const result = json.result || {};
      dispatch({
        type: 'RECEIVE_CURRENT_USER',
        user: {
          blurb: result.blurb || '', website: result.website || '',
          soundcloud: result.soundcloud || '', bandcamp: result.bandcamp || '', github: result.github || '', community: result.community || '', avatarUrl: result.avatarUrl || null }
      });
      return { ok: true };
    }))
    .catch(() => ({ ok: false, message: 'The profile could not be saved.' }));
};

export const saveProfile = (wpUserId, { blurb, website, soundcloud, bandcamp, github, community }) => dispatch =>
  request(dispatch, `/users/${wpUserId}/profile`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blurb, website, soundcloud, bandcamp, github, community })
  });

export const uploadAvatar = (wpUserId, file) => dispatch => {
  // The API checks the bytes; this only saves a pointless upload.
  if (!file || AVATAR_TYPES.indexOf(file.type) === -1) {
    return Promise.resolve({ ok: false, message: 'The avatar must be a PNG, JPEG, GIF or WebP image.' });
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return Promise.resolve({ ok: false, message: 'The avatar can be at most ' + MAX_AVATAR_BYTES + ' bytes.' });
  }
  const data = new FormData();
  data.append('avatar', file, file.name);
  return request(dispatch, `/users/${wpUserId}/avatar`, { method: 'POST', body: data });
};

export const removeAvatar = wpUserId => dispatch =>
  request(dispatch, `/users/${wpUserId}/avatar`, { method: 'DELETE' });

export default saveProfile;
