'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const busboy = require('busboy');

const config = require('./config');
const fileNames = require('./file-names');

/**
 * Patch source files, stored under UPLOAD_PATH:
 *
 *   <UPLOAD_PATH>/<patchId>/<name>      files of a patch
 *   <UPLOAD_PATH>/tmp-<hash>/<name>     files uploaded for a patch that is not saved yet
 *
 * Served as /api/patch/<patchId or tmp-hash>/files/<name>. A tmp directory is named after a keyed hash of the
 * user and the upload token, so only that user can claim it when saving the patch.
 *
 * A name may have up to three `/`-separated segments (lib/file-names.js): `lib/voice.pd` is the file
 * <UPLOAD_PATH>/<patchId>/lib/voice.pd. Every path built from a name is resolved inside the patch's directory and
 * checked to stay there, and no symlink is followed anywhere below the upload root (the API writes every file and
 * folder there itself, so a symlink is never one of its own). Uploads (multipart) stay flat.
 *
 * A patch id names its directory in lower case only. A patch's directory holds at most UPLOAD_MAX_FILES files,
 * counted on disk, and no two names that differ only in case (one file on a case-insensitive volume); their
 * per-file lock is one. Stored files are read through a descriptor opened with O_NOFOLLOW. The checks assume the
 * API is the only writer below UPLOAD_PATH (docs/install.md, "Patch files: the API is the only writer").
 *
 * The lstat checks (`hasSymlink`) leave a window before the use. Where /proc/self/fd exists (Linux), the folders
 * above a file are therefore also walked by descriptor (`withParent`): the patch's directory, then each folder of
 * the name, is opened with O_DIRECTORY|O_NOFOLLOW relative to the descriptor of the one above, and the file is
 * opened, created, renamed or deleted relative to the last descriptor, and so are the folders removed when they
 * are left empty and the two trees of the move at POST /patches (`moveTreeFd`). A folder swapped for a symlink after the
 * check is then refused (or the operation stays in the folder first opened), and never followed. Elsewhere the
 * path-based checks alone apply, as before.
 */

const ALLOWED_EXTENSIONS = [ 'c', 'h', 'cc', 'cpp', 'hpp', 's', 'pd', 'dsp', 'maxproj', 'maxpat', 'gendsp', 'genexpr', 'soul', 'soulpatch' ];
const PHP_EXTENSION = /^(php\d?|phtml|phar|pht)$/i;
const NAME_PATTERN = fileNames.SEGMENT_PATTERN;
const TMP_DIR_PATTERN = /^tmp-[a-f0-9]{32}$/;
const PATCH_ID_ANY_CASE = /^[a-f0-9]{24}$/i;
const PATCH_ID = /^[a-f0-9]{24}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_NAME_LENGTH = fileNames.MAX_NAME_LENGTH;

const invalidPath = () => ({ public: true, status: 400, message: 'Invalid file path.' });
const inTheWay = () => ({ public: true, status: 409, message: 'A file or folder of that name is in the way.' });
const inOtherCase = () => ({ public: true, status: 409, message: 'A file or folder of that name, in other case, is in the way.' });
const tooManyFilesMessage = () => `At most ${config.uploads.maxFiles} files per patch.`;
const tooManyFiles = () => ({ public: true, status: 400, message: tooManyFilesMessage() });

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

const { isValidName } = fileNames;

/**
 * The directory of a patch's files (the id is validated by the caller) or of a tmp upload. A patch id names its
 * directory in lower case only (lib/ids.js canonicalPatchId): an id in another case is never a directory.
 */
const dirPath = dir => {
  if (PATCH_ID_ANY_CASE.test(dir) && !PATCH_ID.test(dir)) {
    throw new Error('Invalid directory.');
  }
  const full = path.resolve(root(), dir);
  if (path.dirname(full) !== root()) { // never anywhere but directly below the upload root
    throw new Error('Invalid directory.');
  }
  return full;
};

/**
 * Where a file of `dir` is: `{ base, segments, target }`, the patch's directory, the name's segments and the file's
 * resolved path, or null when the directory or the name is not valid. `target` is always strictly inside `base`.
 */
const locate = (dir, name) => {
  if (!isValidName(name)) {
    return null;
  }
  let base;
  try {
    base = dirPath(dir);
  } catch (e) {
    return null;
  }
  const segments = name.split('/');
  const target = path.resolve(base, ...segments);
  if (!target.startsWith(base + path.sep)) { // cannot happen with a valid name; never anywhere else
    return null;
  }
  return { base, segments, target };
};

/** The paths from the patch's directory down to the file: base, base/a, base/a/b, ..., target. */
const pathsOf = location => {
  const paths = [ location.base ];
  location.segments.forEach(segment => paths.push(path.join(paths[paths.length - 1], segment)));
  return paths;
};

/** `fs.lstatSync`, or null when there is nothing there (or a file is where a folder should be). */
const lstatOrNull = file => {
  try {
    return fs.lstatSync(file);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      return null;
    }
    throw e;
  }
};

/** Whether the patch's directory, a folder of the name or the file itself is a symlink. */
const hasSymlink = location => {
  for (const file of pathsOf(location)) {
    const stat = lstatOrNull(file);
    if (stat === null) {
      return false; // nothing below a missing path exists either
    }
    if (stat.isSymbolicLink()) {
      return true;
    }
  }
  return false;
};

/**
 * Creates the patch's directory and the folders of the name, as `mkdir -p` does, but one level at a time and never
 * through a symlink (rejects with 400) or a file where a folder should be (409). The upload root itself is created
 * with `recursive` and may be a symlink (a deployment's choice, not a file of a patch).
 */
const makeDirs = location => {
  fs.mkdirSync(root(), { recursive: true, mode: 0o775 });
  const folders = pathsOf(location).slice(0, -1);
  folders.forEach(folder => {
    let stat = lstatOrNull(folder);
    if (stat === null) {
      try {
        fs.mkdirSync(folder, { mode: 0o775 });
      } catch (e) {
        if (e.code !== 'EEXIST') {
          throw e;
        }
      }
      stat = fs.lstatSync(folder);
    }
    if (stat.isSymbolicLink()) {
      throw invalidPath();
    }
    if (!stat.isDirectory()) {
      throw inTheWay();
    }
  });
};

const PROC_FD = '/proc/self/fd';
const hasProcFd = (() => {
  try {
    return fs.statSync(PROC_FD).isDirectory();
  } catch (e) {
    return false;
  }
})();

/**
 * Opens the folder `segment` of the directory open as `parentFd`, with O_DIRECTORY|O_NOFOLLOW, and returns its
 * descriptor; null when it is missing. With `create` a missing folder is made first. A symlink there is refused
 * (400), a file (409).
 */
const openFolder = (parentFd, segment, create) => {
  const folder = `${PROC_FD}/${parentFd}/${segment}`;
  const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
  try {
    return fs.openSync(folder, flags);
  } catch (e) {
    if (e.code === 'ENOENT') {
      if (!create) {
        return null;
      }
      try {
        fs.mkdirSync(folder, { mode: 0o775 });
      } catch (made) {
        if (made.code !== 'EEXIST') {
          throw made;
        }
      }
      return openFolder(parentFd, segment, false);
    }
    if (e.code === 'ELOOP' || e.code === 'ENOTDIR') {
      const stat = lstatOrNull(folder);
      if (stat && !stat.isSymbolicLink()) {
        throw inTheWay();
      }
      throw invalidPath();
    }
    throw e;
  }
};

/**
 * Calls `fn(parent)` with the folder that holds the file, as a path to build the file's own path from
 * (`${parent}/${last segment}`). On Linux that path goes through the descriptor of the folder, opened by walking
 * the patch's directory and the folders of the name with O_NOFOLLOW (see the top of this file); the descriptor is
 * closed when `fn` returns, so `fn` must be synchronous. With `create` the missing folders are made, one level at
 * a time. Returns `fn`'s result, or null when a folder is missing (and `create` is not set). Throws 400 for a
 * symlink on the way and 409 for a file where a folder should be.
 */
const withParent = (location, create, fn) => withFolder(location, location.segments.slice(0, -1), create, fn);

/**
 * Like `withParent`, for the folder reached by the first `segments` of the location's name (none: the patch's own
 * directory): calls `fn(folder)` with a path through the folder's descriptor. Without /proc/self/fd, `fn` gets the
 * plain path of the folder.
 */
const withFolder = (location, segments, create, fn) => {
  if (!hasProcFd) {
    if (create) {
      makeDirs(location);
    }
    return fn(path.join(location.base, ...segments));
  }
  if (create) {
    fs.mkdirSync(root(), { recursive: true, mode: 0o775 }); // the root itself may be a symlink (a deployment's choice)
  }
  let fd;
  try {
    fd = fs.openSync(root(), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      return null;
    }
    throw e;
  }
  try {
    for (const segment of [ path.basename(location.base), ...segments ]) {
      const next = openFolder(fd, segment, create);
      fs.closeSync(fd);
      fd = next === null ? undefined : next;
      if (next === null) {
        return null;
      }
    }
    return fn(`${PROC_FD}/${fd}`);
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
};

/** Checks the file's own path before it is written: not a symlink (400), not a folder (409). */
const checkTarget = target => {
  const stat = lstatOrNull(target);
  if (stat && stat.isSymbolicLink()) {
    throw invalidPath();
  }
  if (stat && !stat.isFile()) {
    throw inTheWay();
  }
};

/**
 * Refuses (409) a name that a file or folder of the patch already has in another case: `Lib/voice.pd` or
 * `lib/Voice.pd` next to `lib/voice.pd`. On a case-insensitive volume those are one file (review F4).
 */
const checkCase = location => {
  const paths = pathsOf(location);
  for (let i = 0; i < location.segments.length; i++) {
    const stat = lstatOrNull(paths[i]);
    if (stat === null || !stat.isDirectory()) {
      return;
    }
    const segment = location.segments[i];
    const lower = segment.toLowerCase();
    const entries = fs.readdirSync(paths[i]);
    if (entries.some(entry => entry !== segment && entry.toLowerCase() === lower)) {
      throw inOtherCase();
    }
    if (!entries.includes(segment)) {
      return;
    }
  }
};

/**
 * The number of files below a directory (anything that is not a folder: also a symlink or a temporary file),
 * without following a symlink, at most MAX_DEPTH folders deep (nothing deeper is the API's).
 */
const countFiles = (folder, depth = 0) => {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      return 0;
    }
    throw e;
  }
  return entries.reduce((count, entry) => {
    if (entry.isDirectory()) {
      return count + (depth + 1 < fileNames.MAX_DEPTH ? countFiles(path.join(folder, entry.name), depth + 1) : 0);
    }
    return count + 1;
  }, 0);
};

/** Whether a patch's directory has room for one more file: config.uploads.maxFiles files on disk at most (review F2). */
const hasRoom = location => countFiles(location.base) < config.uploads.maxFiles;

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
  const base = name.split('/').pop();
  const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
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
const parseMultipart = (req, { field: wanted = 'files', maxFileBytes = config.uploads.maxFileBytes, maxFiles = config.uploads.maxFiles } = {}) => new Promise((resolve, reject) => {
  const type = req.headers['content-type'] || '';
  if (!/^multipart\/form-data/i.test(type)) {
    return reject({ public: true, status: 400, message: 'Expected a multipart/form-data request.' });
  }
  let parser;
  try {
    parser = busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      limits: { fileSize: maxFileBytes + 1, files: maxFiles + 1, fields: 5, fieldSize: 1024, parts: maxFiles + 6 },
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
      if (field === wanted && info.filename !== undefined && info.filename !== '') {
        files.push(entry);
      }
    });
  });
  parser.on('filesLimit', () => {
    tooMany = true;
  });
  parser.on('error', () => reject({ public: true, status: 400, message: 'Malformed multipart request.' }));
  parser.on('close', () => {
    if (tooMany || files.length > maxFiles) {
      return reject({ public: true, status: 400, message: `At most ${maxFiles} files per request.` });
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
      const location = locate(dir, name);
      if (!location || location.segments.length !== 1) { // cannot happen with a sanitised name; never write elsewhere
        throw new Error('Invalid path.');
      }
      const stored = withParent(location, true, parent => {
        const target = `${parent}/${name}`;
        checkTarget(target);
        if (!isTmpDir(dir) && lstatOrNull(target) === null && !hasRoom(location)) {
          return false;
        }
        fs.writeFileSync(target, file.buffer, { mode: 0o664 });
        return true;
      });
      results.push(stored
        ? { name, path: urlPath(dir, name), err: false, msg: 'File uploaded successfully.' }
        : { name, err: true, msg: tooManyFilesMessage() });
    } catch (e) {
      process.stderr.write(`upload: could not store ${name} in ${dir}: ${e.message}\n`);
      results.push({ name, err: true, msg: 'Error while uploading file.' });
    }
  }
  return results;
};

/**
 * `{ root, name, path }` of a stored file (`path` is the file's resolved path, inside `root`, the patch's
 * directory), or null when the directory or name is not valid or a symlink is on the way.
 */
const filePath = (dir, name) => {
  const location = locate(dir, name);
  try {
    if (!location || hasSymlink(location)) {
      return null;
    }
  } catch (e) {
    return null;
  }
  return { root: location.base, name, path: location.target };
};

/** Deletes a patch's directory with its files. */
const removeDir = dir => {
  fs.rmSync(dirPath(dir), { recursive: true, force: true });
};

/**
 * The name of the patch's stored file that a `github` entry points at, or null when it points elsewhere:
 * `/api/patch/<patchId>/files/<name>` (also with a host) or the WordPress form
 * `<host>/wp-content/uploads/patch-files/<patchId>/<name>`, both read from UPLOAD_PATH/<patchId>/<name>.
 *
 * @param {string} patchId - canonical (lower case)
 * @param {*} entry
 * @return {?string}
 */
const storedNameOf = (patchId, entry) => {
  if (typeof entry !== 'string' || !entry) {
    return null;
  }
  let pathname;
  try {
    pathname = entry.charAt(0) === '/' ? entry.split(/[?#]/)[0] : new URL(entry).pathname;
  } catch (e) {
    return null;
  }
  const match = /^\/api\/patch\/([^/]+)\/files\/(.+)$/.exec(pathname) || /^\/wp-content\/uploads\/patch-files\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (!match || match[1].toLowerCase() !== patchId) {
    return null;
  }
  let name;
  try {
    name = decodeURIComponent(match[2]);
  } catch (e) {
    return null;
  }
  return isValidName(name) ? name : null;
};

/** The names of the patch's stored files that a `github` list points at (`storedNameOf`). */
const storedNamesOf = (patchId, github) =>
  new Set((Array.isArray(github) ? github : []).map(entry => storedNameOf(patchId, entry)).filter(name => name !== null));

/** The strong entity tag of some bytes: their sha256, in hex, quoted. */
const etagOf = buffer => `"${crypto.createHash('sha256').update(buffer).digest('hex')}"`;

/**
 * The bytes of a stored file, or null when there is no such file (also: not a regular file, larger than
 * `maxBytes`, or a symlink on the way). The folders are opened by descriptor (`withParent`) and the file with
 * O_NOFOLLOW, and read through that descriptor, so a symlink planted after the check is not followed either.
 *
 * @return {?{name: string, buffer: Buffer}}
 */
const readStoredFile = (dir, name, { maxBytes = Infinity } = {}) => {
  const file = filePath(dir, name);
  if (!file) {
    return null;
  }
  const location = locate(dir, name);
  const last = location.segments[location.segments.length - 1];
  try {
    return withParent(location, false, parent => {
      let fd;
      try {
        fd = fs.openSync(`${parent}/${last}`, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > maxBytes) {
          return null;
        }
        return { name: file.name, buffer: fs.readFileSync(fd) };
      } finally {
        if (fd !== undefined) {
          fs.closeSync(fd);
        }
      }
    });
  } catch (e) {
    if (e.public || e.code === 'ENOENT' || e.code === 'EISDIR' || e.code === 'ENOTDIR' || e.code === 'ELOOP') {
      return null; // also a symlink or a file where a folder should be, found when the folders were opened
    }
    throw e;
  }
};

/**
 * The bytes of a stored file and their entity tag, or null when there is no such file (`readStoredFile`).
 *
 * @return {?{buffer: Buffer, etag: string}}
 */
const readWithTag = (dir, name) => {
  const stored = readStoredFile(dir, name);
  return stored ? { buffer: stored.buffer, etag: etagOf(stored.buffer) } : null;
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

/**
 * Runs `fn` (sync or async) once no other `withFileLock` for the same file is running; resolves to its result.
 * Names that differ only in case share a lock: on a case-insensitive volume they are one file (review F4).
 */
const withFileLock = (dir, name, fn) => {
  const key = `${dir}/${name}`.toLowerCase();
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
 * the request's `If-Match` (replace: the file exists and its tag is one of these, or `*`; the weak form of the tag matches too, see below)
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
  const location = locate(dir, name);
  if (!location) {
    throw { public: true, status: 400, message: 'Invalid file name.' };
  }
  if (hasSymlink(location)) {
    throw invalidPath();
  }
  const problem = checkFile(name, buffer, false);
  if (problem) {
    throw { public: true, status: 400, message: problem };
  }
  const current = fileHash(dir, name);
  const failed = () => ({ public: true, status: 412, message: 'Precondition failed.', etag: current });
  if (ifMatch !== undefined) {
    const tags = parseTags(ifMatch);
    // The tag is the sha256 of the stored bytes, so W/"<that hash>" can only be a proxy's weakened copy of it: nginx's
    // gzip turns `ETag: "<hash>"` into `W/"<hash>"` when it compresses the file, and the browser sends that back. It
    // names the same bytes, so it matches (a strict comparison refused every save behind the live site's nginx).
    if (current === null || !(tags === '*' || tags.some(t => t.tag === current))) {
      throw failed();
    }
  }
  if (ifNoneMatch !== undefined && current !== null) {
    throw failed();
  }
  if (current === null) { // a new file: no other in another case, and room for it on disk
    checkCase(location);
    if (!hasRoom(location)) {
      throw tooManyFiles();
    }
  }
  const last = location.segments[location.segments.length - 1];
  withParent(location, true, parent => {
    const target = `${parent}/${last}`;
    checkTarget(target);
    // A dot-file next to the target: never served or adopted (not a valid segment).
    const tmp = `${parent}/.${last}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, buffer, { mode: 0o664, flag: 'wx' });
      fs.renameSync(tmp, target);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (e.code === 'EISDIR' || e.code === 'ENOTDIR' || e.code === 'ENOTEMPTY' || e.code === 'EEXIST') {
        throw inTheWay();
      }
      throw e;
    }
  });
  return { created: current === null, etag: etagOf(buffer) };
};

/**
 * Deletes one stored file, if it is there (never a folder, never through a symlink), and then the folders of its
 * name that are left empty (never the patch's directory itself).
 */
const removeFile = (dir, name) => {
  const location = locate(dir, name);
  if (!location || hasSymlink(location)) {
    return;
  }
  const last = location.segments[location.segments.length - 1];
  try {
    const removed = withParent(location, false, parent => {
      const stat = lstatOrNull(`${parent}/${last}`);
      if (!stat || !stat.isFile()) {
        return false;
      }
      fs.rmSync(`${parent}/${last}`, { force: true });
      return true;
    });
    if (!removed) {
      return;
    }
  } catch (e) {
    if (e.public) {
      return; // a symlink or a file where a folder should be
    }
    throw e;
  }
  // The emptied folders, deepest first. Each is removed relative to the descriptor of the folder above it.
  for (let depth = location.segments.length - 1; depth >= 1; depth--) {
    try {
      withFolder(location, location.segments.slice(0, depth - 1), false, parent => {
        fs.rmdirSync(`${parent}/${location.segments[depth - 1]}`); // only when empty
      });
    } catch (e) {
      break; // not empty, gone, or a symlink on the way
    }
  }
};

/**
 * Moves the files and folders below `from` into `to`, recursively, at most MAX_DEPTH segments deep. Only valid
 * names move (so no dot-file, such as a temporary name); a symlink is never followed or moved, and nothing in `to`
 * is replaced by something of another kind.
 *
 * `from` and `to` are paths: either plain, or through a descriptor (`/proc/self/fd/<n>`, see `moveTreeFd`).
 */
const moveTree = (from, to, prefix = '', walk = null) => {
  fs.readdirSync(from, { withFileTypes: true }).forEach(entry => {
    const name = prefix + entry.name;
    if (!fileNames.isValidSegment(entry.name) || !isValidName(name)) {
      return;
    }
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    const existing = lstatOrNull(target);
    if (entry.isDirectory()) { // a Dirent is the entry itself: a symlink to a folder is not a directory
      if (name.split('/').length >= fileNames.MAX_DEPTH) {
        return;
      }
      if (existing === null) {
        fs.mkdirSync(target, { mode: 0o775 });
      } else if (existing.isSymbolicLink() || !existing.isDirectory()) {
        return;
      }
      if (walk) {
        walk(source, target, name + '/');
      } else {
        moveTree(source, target, name + '/');
      }
      if (existing === null) {
        try {
          fs.rmdirSync(target); // only when nothing moved into it
        } catch (e) { /* not empty */ }
      }
    } else if (entry.isFile() && (existing === null || existing.isFile())) {
      fs.renameSync(source, target);
    }
  });
};

/**
 * `moveTree` for two open folders: each subfolder is opened with O_DIRECTORY|O_NOFOLLOW relative to the descriptor
 * of the folder above, on both sides, before anything moves in or out of it. A folder swapped for a symlink after
 * the checks is refused (skipped), never followed. The caller owns `fromFd` and `toFd`.
 */
const moveTreeFd = (fromFd, toFd, prefix = '') => {
  const walk = (source, target, subPrefix) => {
    const segment = path.basename(source); // `source` and `target` end in the same segment
    const sub = [];
    try {
      for (const fd of [ fromFd, toFd ]) {
        const opened = openFolder(fd, segment, false);
        if (opened === null) {
          return;
        }
        sub.push(opened);
      }
      moveTreeFd(sub[0], sub[1], subPrefix);
    } catch (e) {
      if (!e.public) {
        throw e;
      } // a symlink (or a file) where a folder should be: skip it
    } finally {
      sub.forEach(fd => fs.closeSync(fd));
    }
  };
  moveTree(`${PROC_FD}/${fromFd}`, `${PROC_FD}/${toFd}`, prefix, walk);
};

/**
 * Moves the tree of the tmp directory into the patch's directory, both opened by descriptor from the upload root
 * (O_DIRECTORY|O_NOFOLLOW), so that neither can be swapped for a symlink after the lstat checks. A tmp directory
 * that has become a symlink moves nothing; a patch directory that has, is an error, as a symlink there always was.
 */
const moveFolders = (tmpDir, patchId) => {
  const fds = [];
  try {
    fds.push(fs.openSync(root(), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY));
    let from;
    try {
      from = openFolder(fds[0], tmpDir, false);
    } catch (e) {
      if (e.public) {
        return; // swapped for a symlink or a file: nothing to move (the caller removes it)
      }
      throw e;
    }
    if (from === null) {
      return;
    }
    fds.push(from);
    let to;
    try {
      to = openFolder(fds[0], patchId, true);
    } catch (e) {
      throw e.public ? new Error('Invalid directory.') : e;
    }
    fds.push(to);
    moveTreeFd(from, to);
  } finally {
    fds.forEach(fd => fs.closeSync(fd));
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
      const sourceStat = lstatOrNull(source);
      if (sourceStat === null) {
        return;
      }
      if (sourceStat.isDirectory()) {
        const target = dirPath(patchId);
        fs.mkdirSync(root(), { recursive: true, mode: 0o775 });
        if (lstatOrNull(target) === null) {
          fs.mkdirSync(target, { mode: 0o775 });
        }
        const targetStat = fs.lstatSync(target);
        if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
          throw new Error('Invalid directory.');
        }
        if (hasProcFd) {
          moveFolders(tmpDir, patchId);
        } else {
          moveTree(source, target);
        }
      }
      fs.rmSync(source, { recursive: true, force: true }); // a symlink is removed, not followed
    },
  };
};

/**
 * Copies the regular files and folders below `from` into `to`, recursively, at most MAX_DEPTH segments deep. Only
 * valid names are copied (no dot-file); a symlink is never followed or copied.
 */
const copyTree = (from, to, prefix = '') => {
  fs.readdirSync(from, { withFileTypes: true }).forEach(entry => {
    const name = prefix + entry.name;
    if (!fileNames.isValidSegment(entry.name) || name.split('/').length > fileNames.MAX_DEPTH) {
      return;
    }
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(target, { recursive: true, mode: 0o775 });
      copyTree(source, target, name + '/');
    } else if (entry.isFile() && isValidName(name)) {
      fs.copyFileSync(source, target);
    }
  });
};

/**
 * Copies the files of one patch to another (a fork) and returns the `github` list with the URLs of the
 * original's files pointing at the copy's. Other URLs (GitHub) are kept. `copy()` performs the copy.
 *
 * @return {{github: Array<string>, copy: Function}}
 */
const forkFiles = (fromId, toId, github) => {
  const from = new RegExp(`^((?:https?://[^/]+)?)/api/patch/${fromId}/files/`);
  return {
    github: (github || []).map(url => (typeof url === 'string' ? url.replace(from, `$1/api/patch/${toId}/files/`) : url)),
    copy() {
      const source = dirPath(fromId);
      if (!fs.existsSync(source)) {
        return;
      }
      const target = dirPath(toId);
      fs.mkdirSync(target, { recursive: true, mode: 0o775 });
      copyTree(source, target);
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
  storedNamesOf,
  inOtherCase,
  tooManyFiles,
  etagOf,
  readStoredFile,
  readWithTag,
  fileHash,
  noneMatch,
  withFileLock,
  writeFileIfMatch,
  removeFile,
  adoptTmp,
  forkFiles,
  purgeStaleTmp,
};
