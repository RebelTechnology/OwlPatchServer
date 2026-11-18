'use strict';

/**
 * The source URLs in `patch.github[]` and what the migration does with each.
 *
 * The live site stores an uploaded file as the absolute URL the old SPA built from the upload's answer:
 * `<protocol>//<host>/wp-content/uploads/patch-files/<dir>/<name>`, with the name as uploaded (not
 * percent-encoded: spaces and non-ASCII stay as they are; encoded forms are read too). `<dir>` is the patch id, or
 * `tmp-<10 hex>` when the plugin's clean-up never moved the file, or an older `tmp<uniqid>` form. Hosts seen in the
 * old validator: www.rebeltech.org, dev.rebeltech.org, hoxtonowl.com, www.hoxtonowl.com, staging.hoxtonowl.com,
 * hoxtonowl.localhost:8000; any host is accepted here.
 *
 * The API stores its files as `/api/patch/<patchId>/files/<name>`, `<name>` in `[A-Za-z0-9._-]`
 * (api/lib/patch-files.js); `sanitizeName` is the same rule as the API's.
 */

const UPLOAD = /^(?:(https?:)?\/\/([^/?#]+))?\/wp-content\/uploads\/patch-files\/([^/?#]+)\/([^?#]+?)\/?(?:[?#].*)?$/i;
const API_FILE = /^(?:https?:\/\/[^/?#]+)?\/api\/patch\/([^/?#]+)\/files\/([^/?#]+)$/;
const GITHUB_BLOB = /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\/.+$/i;

// api/lib/patch-files.js
const NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const MAX_NAME_LENGTH = 200;

const sanitizeName = original => {
  if (typeof original !== 'string') {
    return null;
  }
  let name = original.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_');
  name = name.slice(-MAX_NAME_LENGTH);
  return NAME_PATTERN.test(name) && name !== '_' ? name : null;
};

/** Percent-decodes when the text holds valid escapes; leaves it as it is otherwise. */
const decode = text => {
  try {
    return decodeURIComponent(text);
  } catch (e) {
    return text;
  }
};

/**
 * Classifies a `github` entry.
 *
 * @return {Object} one of
 *   { kind: 'upload', host, dir, name }   a WordPress upload; dir and name decoded
 *   { kind: 'api', dir, name }            already an API path (migrated before)
 *   { kind: 'github' }                    a GitHub blob URL, kept
 *   { kind: 'other' }                     anything else, kept and reported
 */
const classify = url => {
  if (typeof url !== 'string') {
    return { kind: 'other' };
  }
  const trimmed = url.trim();
  const api = API_FILE.exec(trimmed);
  if (api) {
    return { kind: 'api', dir: api[1], name: api[2] };
  }
  const upload = UPLOAD.exec(trimmed);
  if (upload && !upload[4].includes('/')) {
    return { kind: 'upload', host: upload[2] || null, dir: decode(upload[3]), name: decode(upload[4]) };
  }
  if (GITHUB_BLOB.test(trimmed)) {
    return { kind: 'github' };
  }
  return { kind: 'other' };
};

const apiPath = (patchId, name) => `/api/patch/${patchId}/files/${name}`;

/** `name` with `_<n>` before its extension. */
const withSuffix = (name, n) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}_${n}${name.slice(dot)}` : `${name}_${n}`;
};

module.exports = { classify, sanitizeName, apiPath, withSuffix, NAME_PATTERN };
