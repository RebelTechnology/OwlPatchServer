'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const { MEDIA_PREFIX, mediaOf } = require('./collections');

/**
 * Images and audio uploaded for collections: `<UPLOAD_PATH>/collection-media/<16 hex>.<ext>`, served as
 * `/api/collections/media/<name>`. The type comes from the file's first bytes, never from its name or the type the
 * client claims. Images: PNG, JPEG, GIF, WebP (no SVG: it can carry script). Audio: MP3, Ogg, WAV, FLAC, M4A.
 * Names are made up here, so a name from a client never reaches the file system.
 */

const DIR = 'collection-media';
const NAME_PATTERN = /^[a-f0-9]{16}\.(?:png|jpg|gif|webp|mp3|ogg|wav|flac|m4a)$/;

const TYPES = {
  png: { kind: 'image', type: 'image/png' },
  jpg: { kind: 'image', type: 'image/jpeg' },
  gif: { kind: 'image', type: 'image/gif' },
  webp: { kind: 'image', type: 'image/webp' },
  mp3: { kind: 'audio', type: 'audio/mpeg' },
  ogg: { kind: 'audio', type: 'audio/ogg' },
  wav: { kind: 'audio', type: 'audio/wav' },
  flac: { kind: 'audio', type: 'audio/flac' },
  m4a: { kind: 'audio', type: 'audio/mp4' },
};

/** The extension for the bytes of a file, or null when it is not an accepted type. */
const detect = b => {
  const text = (from, to) => b.slice(from, to).toString('latin1');
  if (b.length < 12) {
    return null;
  }
  if (b[0] === 0x89 && text(1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (/^GIF8[79]a/.test(text(0, 6))) return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 4) === 'fLaC') return 'flac';
  if (text(4, 8) === 'ftyp') return 'm4a';
  if (text(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'mp3';
  return null;
};

const root = () => path.resolve(config.uploads.path, DIR);

/**
 * Checks and stores one uploaded file. Returns { name, path, kind, type } or { err: true, msg }.
 */
const store = file => {
  const ext = file.buffer && detect(file.buffer);
  const info = ext && TYPES[ext];
  if (!info) {
    return { err: true, msg: 'File type not allowed: use a PNG, JPEG, GIF or WebP image, or an MP3, Ogg, WAV, FLAC or M4A audio file.' };
  }
  const limit = info.kind === 'image' ? config.uploads.maxCollectionImageBytes : config.uploads.maxCollectionAudioBytes;
  if (file.truncated || file.buffer.length > limit) {
    return { err: true, msg: 'File is too large.' };
  }
  const name = `${crypto.randomBytes(8).toString('hex')}.${ext}`;
  fs.mkdirSync(root(), { recursive: true, mode: 0o775 });
  fs.writeFileSync(path.join(root(), name), file.buffer, { mode: 0o664 });
  return { name, path: MEDIA_PREFIX + name, kind: info.kind, type: info.type };
};

/** `{ root, name, type }` for res.sendFile, or null for a name that is not one of ours. */
const filePath = name => (NAME_PATTERN.test(name) ? { root: root(), name, type: TYPES[name.split('.')[1]].type } : null);

/** The names of the stored files, or [] when nothing was uploaded yet. */
const list = () => {
  try {
    return fs.readdirSync(root()).filter(name => NAME_PATTERN.test(name)).sort();
  } catch (e) {
    return [];
  }
};

/** The stored files that no collection in `docs` refers to. */
const unreferenced = docs => {
  const used = new Set();
  docs.forEach(doc => mediaOf(doc).forEach(name => used.add(name)));
  return list().filter(name => !used.has(name));
};

/**
 * Deletes the files in `candidates` (a Set or array of names) that none of `docs` (every collection as it is now)
 * refers to. Returns the names deleted. A file another collection still uses is never deleted; a failure to delete
 * is logged and does not fail the caller.
 */
const removeUnused = (candidates, docs) => {
  const used = new Set();
  docs.forEach(doc => mediaOf(doc).forEach(name => used.add(name)));
  const removed = [];
  [ ...candidates ].filter(name => NAME_PATTERN.test(name) && !used.has(name)).forEach(name => {
    try {
      fs.unlinkSync(path.join(root(), name));
      removed.push(name);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        process.stderr.write(`collection media: could not delete ${name}: ${e.message}\n`);
      }
    }
  });
  return removed;
};

module.exports = { detect, store, filePath, list, unreferenced, removeUnused };
