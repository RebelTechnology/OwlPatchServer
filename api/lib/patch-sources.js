'use strict';

const fs = require('fs');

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
  const location = patchFiles.filePath(decodedDir, decodedName); // only directly below UPLOAD_PATH/<dir>/, no symlink
  if (!location) {
    throw failed(url);
  }
  const file = location.path;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_SOURCE_BYTES) {
      throw new Error('not a readable file');
    }
    return { name: location.name, content: fs.readFileSync(file) };
  } catch (e) {
    throw failed(url);
  }
};

const readGitHub = async (match, url) => {
  const [ , owner, repo, branch, filePath ] = match;
  const name = filePath.split('/').pop().split('?')[0];
  const api = `${config.github.apiUrl}/repos/${owner}/${repo}/contents/${filePath.split('?')[0]}?ref=${encodeURIComponent(branch)}`;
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
  return { name: decodeURIComponent(name), content };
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
