'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const busboy = require('busboy');

const config = require('./config');

/**
 * Patch source files, stored under UPLOAD_PATH:
 *
 *   <UPLOAD_PATH>/<patchId>/<name>      files of a patch
 *   <UPLOAD_PATH>/tmp-<hash>/<name>     files uploaded for a patch that is not saved yet
 *
 * Served as /api/patch/<patchId or tmp-hash>/files/<name>. A tmp directory is named after a keyed hash of the
 * user and the upload token, so only that user can claim it when saving the patch.
 */

const ALLOWED_EXTENSIONS = [ 'c', 'h', 'cc', 'cpp', 'hpp', 's', 'pd', 'dsp', 'maxproj', 'maxpat', 'gendsp', 'genexpr', 'soul', 'soulpatch' ];
const PHP_EXTENSION = /^(php\d?|phtml|phar|pht)$/i;
const NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const TMP_DIR_PATTERN = /^tmp-[a-f0-9]{32}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_NAME_LENGTH = 200;

const root = () => path.resolve(config.uploads.path);

/** `/api/patch/<dir>/files/<name>`, the URL path under which a stored file is served. */
const urlPath = (dir, name) => `/api/patch/${dir}/files/${name}`;

const isTmpDir = dir => TMP_DIR_PATTERN.test(dir);

/**
 * Reduces an uploaded file name to `[A-Za-z0-9._-]`, without any path component or leading dot.
 *
 * @param {string} original
 * @return {?string} null when nothing usable is left
 */
const sanitizeName = original => {
  if (typeof original !== 'string') {
    return null;
  }
  let name = original.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_');
  name = name.slice(-MAX_NAME_LENGTH);
  return NAME_PATTERN.test(name) && name !== '_' ? name : null;
};

const isValidName = name => typeof name === 'string' && name.length <= MAX_NAME_LENGTH && NAME_PATTERN.test(name);

/** The directory of a patch's files (the id is validated by the caller) or of a tmp upload. */
const dirPath = dir => {
  const full = path.resolve(root(), dir);
  if (path.dirname(full) !== root()) { // never anywhere but directly below the upload root
    throw new Error('Invalid directory.');
  }
  return full;
};

/** The tmp directory name for a user and an upload token. */
const tmpDirFor = (user, token) =>
  'tmp-' + crypto.createHmac('sha256', config.session.secret).update(`${user.wpUserId}:${token}`).digest('hex').slice(0, 32);

const newToken = () => crypto.randomBytes(16).toString('hex');
const isValidToken = token => typeof token === 'string' && TOKEN_PATTERN.test(token);

/**
 * The checks of one uploaded file; returns an error message or null.
 */
const checkFile = (name, buffer, truncated) => {
  if (truncated || buffer.length > config.uploads.maxFileBytes) {
    return 'File is too large.';
  }
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (PHP_EXTENSION.test(ext) || /^\s*<\?php/i.test(buffer.slice(0, 64).toString('latin1'))) {
    return 'File type not allowed.';
  }
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return 'File extension not valid.';
  }
  return null;
};

/**
 * Reads a multipart request (field `files`, plus the optional text field `fileUploadToken`) into memory.
 * Resolves to { files: [{ originalName, buffer, truncated }], fields }. Files over the limit are cut off and
 * flagged, so each file is reported on its own.
 */
const parseMultipart = req => new Promise((resolve, reject) => {
  const type = req.headers['content-type'] || '';
  if (!/^multipart\/form-data/i.test(type)) {
    return reject({ public: true, status: 400, message: 'Expected a multipart/form-data request.' });
  }
  let parser;
  try {
    parser = busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      limits: { fileSize: config.uploads.maxFileBytes + 1, files: config.uploads.maxFiles + 1, fields: 5, fieldSize: 1024, parts: config.uploads.maxFiles + 6 },
    });
  } catch (e) {
    return reject({ public: true, status: 400, message: 'Malformed multipart request.' });
  }
  const files = [];
  const fields = {};
  let tooMany = false;
  parser.on('field', (name, value) => {
    fields[name] = value;
  });
  parser.on('file', (field, stream, info) => {
    const chunks = [];
    const entry = { field, originalName: info.filename, truncated: false, buffer: null };
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('limit', () => {
      entry.truncated = true;
    });
    stream.on('end', () => {
      entry.buffer = Buffer.concat(chunks);
      if (field === 'files' && info.filename !== undefined && info.filename !== '') {
        files.push(entry);
      }
    });
  });
  parser.on('filesLimit', () => {
    tooMany = true;
  });
  parser.on('error', () => reject({ public: true, status: 400, message: 'Malformed multipart request.' }));
  parser.on('close', () => {
    if (tooMany || files.length > config.uploads.maxFiles) {
      return reject({ public: true, status: 400, message: `At most ${config.uploads.maxFiles} files per request.` });
    }
    resolve({ files, fields });
  });
  req.pipe(parser);
});

/**
 * Checks and stores the files of a request in `dir`. Each file gets its own result:
 * { name, path, err, msg }; a file that fails does not stop the others.
 *
 * @param {Object} upload - from parseMultipart
 * @param {string} dir - directory name below the upload root: a patch id or a tmp directory
 * @return {Promise<Array<Object>>}
 */
const storeFiles = async (upload, dir) => {
  const results = [];
  for (const file of upload.files) {
    const name = sanitizeName(file.originalName);
    if (!name) {
      results.push({ name: String(file.originalName), err: true, msg: 'Invalid file name.' });
      continue;
    }
    const problem = checkFile(name, file.buffer, file.truncated);
    if (problem) {
      results.push({ name, err: true, msg: problem });
      continue;
    }
    try {
      const directory = dirPath(dir);
      fs.mkdirSync(directory, { recursive: true, mode: 0o775 });
      const target = path.resolve(directory, name);
      if (path.dirname(target) !== directory) { // cannot happen with a sanitised name; never write elsewhere
        throw new Error('Invalid path.');
      }
      fs.writeFileSync(target, file.buffer, { mode: 0o664 });
      results.push({ name, path: urlPath(dir, name), err: false, msg: 'File uploaded successfully.' });
    } catch (e) {
      process.stderr.write(`upload: could not store ${name} in ${dir}: ${e.message}\n`);
      results.push({ name, err: true, msg: 'Error while uploading file.' });
    }
  }
  return results;
};

/** `{ root, name }` of a stored file, for res.sendFile, or null when the directory or name is not valid. */
const filePath = (dir, name) => {
  if (!isValidName(name)) {
    return null;
  }
  try {
    return { root: dirPath(dir), name };
  } catch (e) {
    return null;
  }
};

/** Deletes a patch's directory with its files. */
const removeDir = dir => {
  fs.rmSync(dirPath(dir), { recursive: true, force: true });
};

/** The strong entity tag of some bytes: their sha256, in hex, quoted. */
const etagOf = buffer => `"${crypto.createHash('sha256').update(buffer).digest('hex')}"`;

/**
 * The bytes of a stored file and their entity tag, or null when there is no such file.
 *
 * @return {?{buffer: Buffer, etag: string}}
 */
const readWithTag = (dir, name) => {
  const file = filePath(dir, name);
  if (!file) {
    return null;
  }
  let buffer;
  try {
    buffer = fs.readFileSync(path.join(file.root, file.name));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR' || e.code === 'ENOTDIR') {
      return null;
    }
    throw e;
  }
  return { buffer, etag: etagOf(buffer) };
};

/** The entity tag of a stored file (`readWithTag`), or null. */
const fileHash = (dir, name) => {
  const stored = readWithTag(dir, name);
  return stored ? stored.etag : null;
};

/**
 * The entity tags of an `If-Match` or `If-None-Match` header: `'*'`, or a list of `{ tag, weak }`.
 * A malformed header gives an empty list.
 */
const parseTags = header => {
  const value = String(header).trim();
  if (value === '*') {
    return '*';
  }
  const tags = [];
  const pattern = /\s*(W\/)?("[\x21\x23-\x7e\x80-\xff]*")\s*(?:,|$)/gy;
  let match;
  let end = 0;
  while (end < value.length && (match = pattern.exec(value))) {
    tags.push({ tag: match[2], weak: !!match[1] });
    end = pattern.lastIndex;
  }
  return end === value.length ? tags : [];
};

/** Weak comparison (If-None-Match, RFC 9110 13.1.2): the opaque tags are the same. */
const noneMatch = (header, etag) => {
  const tags = parseTags(header);
  return !(tags === '*' || tags.some(t => t.tag === etag));
};

// Per-file in-process locks: the API is one Node process, so a compare and a rename never interleave with another
// request's for the same file. (Several API processes would need a lock file instead.)
const locks = new Map();

/** Runs `fn` (sync or async) once no other `withFileLock` for the same file is running; resolves to its result. */
const withFileLock = (dir, name, fn) => {
  const key = `${dir}/${name}`;
  const previous = locks.get(key) || Promise.resolve();
  const run = previous.then(() => fn());
  const settled = run.then(() => undefined, () => undefined);
  locks.set(key, settled);
  settled.then(() => {
    if (locks.get(key) === settled) {
      locks.delete(key);
    }
  });
  return run;
};

/**
 * Writes a file of a patch if the request's precondition holds (call it inside `withFileLock`). The precondition is
 * the request's `If-Match` (replace: the file exists and its tag is one of these, or `*`; a weak tag never matches)
 * or `If-None-Match: *` (create: there is no such file). The name and the bytes get the checks of an upload
 * (`checkFile`). The bytes go to a temporary name first and are renamed, so a reader never sees half a file.
 *
 * Resolves to `{ created, etag }`; rejects with a public error: `400` (name or content), `412` (precondition
 * failed, with `etag` the current tag or null) or `428` (no precondition).
 *
 * @param {string} dir - a patch id
 * @param {string} name
 * @param {Buffer} buffer
 * @param {{ifMatch?: string, ifNoneMatch?: string}} precondition - the request's header values
 */
const writeFileIfMatch = (dir, name, buffer, precondition = {}) => {
  const { ifMatch, ifNoneMatch } = precondition;
  if (ifMatch === undefined && ifNoneMatch === undefined) {
    throw { public: true, status: 428, message: 'Send If-Match with the file\'s ETag to replace it, or If-None-Match: * to create it.' };
  }
  if (ifNoneMatch !== undefined && parseTags(ifNoneMatch) !== '*') {
    throw { public: true, status: 400, message: 'If-None-Match must be *.' };
  }
  if (!isValidName(name)) {
    throw { public: true, status: 400, message: 'Invalid file name.' };
  }
  const problem = checkFile(name, buffer, false);
  if (problem) {
    throw { public: true, status: 400, message: problem };
  }
  const current = fileHash(dir, name);
  const failed = () => ({ public: true, status: 412, message: 'Precondition failed.', etag: current });
  if (ifMatch !== undefined) {
    const tags = parseTags(ifMatch);
    if (current === null || !(tags === '*' || tags.some(t => !t.weak && t.tag === current))) {
      throw failed();
    }
  }
  if (ifNoneMatch !== undefined && current !== null) {
    throw failed();
  }
  const directory = dirPath(dir);
  fs.mkdirSync(directory, { recursive: true, mode: 0o775 });
  const target = path.resolve(directory, name);
  if (path.dirname(target) !== directory) { // cannot happen with a valid name; never write elsewhere
    throw new Error('Invalid path.');
  }
  // A dot-file: never served (isValidName) and never adopted.
  const tmp = path.join(directory, `.${name}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, buffer, { mode: 0o664 });
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return { created: current === null, etag: etagOf(buffer) };
};

/** Deletes one stored file, if it is there. */
const removeFile = (dir, name) => {
  const file = filePath(dir, name);
  if (file) {
    fs.rmSync(path.join(file.root, file.name), { force: true });
  }
};

/**
 * Moves the files uploaded under a token to the new patch's directory and returns the `github` list with the
 * tmp URLs rewritten to the patch's.
 *
 * @return {{github: Array<string>, move: Function}} `move()` performs the move (after the patch is stored)
 */
const adoptTmp = (tmpDir, patchId, github) => {
  // tmpDir is `tmp-` and 32 hex digits (checked by the caller), so it is safe in a pattern.
  const from = new RegExp(`^((?:https?://[^/]+)?)/api/patch/${tmpDir}/files/`);
  const rewritten = (github || []).map(url => (typeof url === 'string' ? url.replace(from, `$1/api/patch/${patchId}/files/`) : url));
  return {
    github: rewritten,
    move() {
      const source = dirPath(tmpDir);
      if (!fs.existsSync(source)) {
        return;
      }
      const target = dirPath(patchId);
      fs.mkdirSync(target, { recursive: true, mode: 0o775 });
      fs.readdirSync(source).forEach(name => {
        if (isValidName(name)) {
          fs.renameSync(path.join(source, name), path.join(target, name));
        }
      });
      fs.rmSync(source, { recursive: true, force: true });
    },
  };
};

/** Removes tmp directories not touched for UPLOAD_TMP_MAX_AGE_SECONDS. */
const purgeStaleTmp = () => {
  const limit = Date.now() - config.uploads.tmpMaxAgeSeconds * 1000;
  let entries = [];
  try {
    entries = fs.readdirSync(root());
  } catch (e) {
    return 0;
  }
  let removed = 0;
  entries.filter(isTmpDir).forEach(dir => {
    try {
      if (fs.statSync(dirPath(dir)).mtimeMs < limit) {
        removeDir(dir);
        removed++;
      }
    } catch (e) { /* gone already */ }
  });
  return removed;
};

module.exports = {
  ALLOWED_EXTENSIONS,
  sanitizeName,
  isValidName,
  isTmpDir,
  tmpDirFor,
  newToken,
  isValidToken,
  urlPath,
  parseMultipart,
  storeFiles,
  filePath,
  removeDir,
  etagOf,
  readWithTag,
  fileHash,
  noneMatch,
  withFileLock,
  writeFileIfMatch,
  removeFile,
  adoptTmp,
  purgeStaleTmp,
};
