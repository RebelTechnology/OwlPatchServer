'use strict';

const config = require('./config');
const patchFiles = require('./patch-files');

/**
 * The source files of a patch, for the compiler: one { name, content: Buffer } per `github` entry, in order
 * (the first is the main file, as in patch-builder.php). An entry is one of
 *
 *   /api/patch/<patchId or tmp-hash>/files/<name>          stored by this API under UPLOAD_PATH (also with a host)
 *   https://<rebeltech host>/wp-content/uploads/patch-files/<dir>/<name>
 *                                                          the WordPress form, read from UPLOAD_PATH/<dir>/<name>
 *                                                          until the migration rewrites the stored URLs
 *   https://github.com/<owner>/<repo>/blob/<branch>/<path> read through GitHub's contents API
 *
 * A file that cannot be read rejects with a SourceError, which the build reports as a failed compile, as
 * patch-builder.php did ("Download of <url> failed.").
 */

class SourceError extends Error {}

// Larger than the compiler's own limit (256 kB) so that the compiler, not this, reports a file that is too big.
const MAX_SOURCE_BYTES = 1024 * 1024;

const API_PATH = /^\/api\/patch\/([^/]+)\/files\/([^/]+)$/;
const LEGACY_UPLOAD_PATH = /^\/wp-content\/uploads\/patch-files\/([^/]+)\/([^/]+)$/;
const GITHUB_BLOB = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i;

const failed = url => new SourceError(`Download of ${url} failed.`);

const readStored = (dir, name, url) => {
  let decodedDir;
  let decodedName;
  try {
    decodedDir = decodeURIComponent(dir);
    decodedName = decodeURIComponent(name);
  } catch (e) {
    throw failed(url);
  }
  // Flat names only: the compiler takes no path in a file name (compiler/src/names.js), and a nested file never
  // reaches a build (docs/api.md, "File names"). API_PATH already stops a `/`; an encoded one (`%2F`) stops here.
  if (decodedName.includes('/') || decodedDir.includes('/')) {
    throw failed(url);
  }
  // O_NOFOLLOW descriptor read (patch-files readStoredFile): only directly below UPLOAD_PATH/<dir>/, never through
  // a symlink, also one swapped in after the checks (review F3).
  const stored = patchFiles.readStoredFile(decodedDir, decodedName, { maxBytes: MAX_SOURCE_BYTES });
  if (!stored) {
    throw failed(url);
  }
  return { name: stored.name, content: stored.buffer };
};

// A source file name the compiler takes (compiler/src/names.js isSafeFileName, copied: the API image does not
// include the compiler): no path, no leading dot or dash, at most 100 characters, no `..`.
const isSafeFileName = name => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(name) && !name.includes('..');

/**
 * The segments of a GitHub blob URL's owner, repo and path, decoded and checked: none empty, `.` or `..`, none
 * with `/`, `\` or NUL after decoding, and a last segment the compiler takes as a file name. Null otherwise.
 * Each goes into the GitHub API URL encoded, so a blob URL cannot steer the request to another API path
 * (review F6: `new URL()` would resolve `a/../../x` and `%2e%2e`).
 */
const blobSegments = (owner, repo, filePath) => {
  let segments;
  try {
    segments = [ owner, repo, ...filePath.split('/') ].map(decodeURIComponent);
  } catch (e) {
    return null;
  }
  if (!segments.every(s => s !== '' && s !== '.' && s !== '..' && !/[/\\\0]/.test(s))) {
    return null;
  }
  return isSafeFileName(segments[segments.length - 1]) ? segments : null;
};

const readGitHub = async (match, url) => {
  const [ , owner, repo, branch, blobPath ] = match;
  const segments = blobSegments(owner, repo, blobPath.split(/[?#]/)[0]);
  if (!segments) {
    throw failed(url);
  }
  const [ o, r, ...filePath ] = segments.map(encodeURIComponent);
  const name = segments[segments.length - 1];
  const api = `${config.github.apiUrl}/repos/${o}/${r}/contents/${filePath.join('/')}?ref=${encodeURIComponent(branch)}`;
  let body;
  try {
    const response = await fetch(api, {
      headers: { 'User-Agent': 'OwlPatchServer', Accept: 'application/vnd.github+json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(config.github.timeoutSeconds * 1000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    body = await response.json();
  } catch (e) {
    process.stderr.write(`sources: ${api}: ${e.message}\n`);
    throw failed(url);
  }
  if (!body || typeof body.content !== 'string') {
    throw failed(url);
  }
  const content = Buffer.from(body.content, 'base64');
  if (content.length > MAX_SOURCE_BYTES) {
    throw failed(url);
  }
  return { name, content };
};

const readOne = async url => {
  if (typeof url !== 'string' || !url) {
    throw failed(url);
  }
  const github = GITHUB_BLOB.exec(url);
  if (github) {
    return readGitHub(github, url);
  }
  let pathname;
  try {
    pathname = url.charAt(0) === '/' ? url.split(/[?#]/)[0] : new URL(url).pathname;
  } catch (e) {
    throw failed(url);
  }
  const stored = API_PATH.exec(pathname) || LEGACY_UPLOAD_PATH.exec(pathname);
  if (!stored) {
    throw failed(url);
  }
  return readStored(stored[1], stored[2], url);
};

/**
 * @param {Object} patch
 * @return {Promise<Array<{name: string, content: Buffer}>>}
 */
const readSources = async patch => {
  const urls = Array.isArray(patch.github) ? patch.github : [];
  if (!urls.length) {
    throw new SourceError('No source code available for this patch.');
  }
  const files = [];
  for (const url of urls) { // one at a time, as patch-builder.php did: kind to GitHub's rate limit
    files.push(await readOne(url));
  }
  return files;
};

module.exports = {
  readSources,
  SourceError,
};
