import { API_END_POINT } from 'constants';

// A thin fetch wrapper for the patch library API (DEL3).
//
// Every API call carries the session cookie (credentials: 'include'), and every state-changing
// request (POST, PUT, DELETE) carries the X-Requested-With header the API requires as its CSRF
// defence: with SameSite=Lax cookies a cross-site form cannot set a custom header, so a request
// that has it is same-origin (see docs/api.md, "Target changes" / Authentication).
//
//   apiRequest('/patch/' + id, { method: 'DELETE' })
//
// `path` is relative to the API root (API_END_POINT). The caller keeps handling the response.
const SAFE_METHODS = ['GET', 'HEAD'];

const apiRequest = (path, options = {}) => {
  const method = (options.method || 'GET').toUpperCase();
  const headers = Object.assign({}, options.headers);
  if (SAFE_METHODS.indexOf(method) === -1) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
  }
  return fetch(API_END_POINT + path, Object.assign({}, options, {
    method,
    headers,
    credentials: 'include'
  }));
};

export default apiRequest;
