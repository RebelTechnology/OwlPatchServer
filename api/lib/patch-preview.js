'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const config = require('./config');

/**
 * The preview audio of a patch (DEL15, "Record a clip"): a recording of the web emulator that the patch's author
 * (or an admin) keeps as the patch's preview. One per patch, stored as
 * `<UPLOAD_PATH>/patch-previews/<patchId>-<16 hex>.<ext>` and described on the patch by
 * `previewAudio: { name, type, version, size }`. Served as `/api/patch/<patchId>/preview-audio`.
 *
 * The type comes from the file's first bytes, never from the name or type the client claims. Accepted: WebM
 * (what Chrome's MediaRecorder writes), Ogg (Firefox), MP4/M4A (Safari), WAV and MP3. Names are made up here, so
 * nothing a client sends reaches the file system.
 */

const DIR = 'patch-previews';
const NAME_PATTERN = /^[a-f0-9]{24}-[a-f0-9]{16}\.(webm|ogg|wav|mp3|m4a)$/;

const TYPES = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
};

const notValid = message => ({ public: true, status: 400, type: 'not_valid', field: 'audio', message });

/** The extension for the bytes of a recording, or null when it is not an accepted type. */
const detect = b => {
  if (!Buffer.isBuffer(b) || b.length < 12) {
    return null;
  }
  const text = (from, to) => b.slice(from, to).toString('latin1');
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(4, 8) === 'ftyp') return 'm4a';
  if (text(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'mp3';
  return null;
};

const root = () => path.resolve(config.uploads.path, DIR);

/** The path of a stored recording; null unless the name is one this module makes. */
const filePath = name => (typeof name === 'string' && NAME_PATTERN.test(name) ? path.join(root(), name) : null);

/**
 * Checks an uploaded recording and stores it.
 *
 * @param {string} patchId
 * @param {?Object} file - { buffer, truncated } from parseMultipart, null when the client sent none
 * @return {{ name: string, type: string, version: string, size: number }} what to store as `patch.previewAudio`
 * @throws a public 400 error
 */
const store = (patchId, file) => {
  if (!file || !file.buffer || !file.buffer.length) {
    throw notValid('No audio uploaded.');
  }
  const max = config.uploads.maxPreviewAudioBytes;
  if (file.truncated || file.buffer.length > max) {
    throw notValid(`The recording can be at most ${max} bytes.`);
  }
  const ext = detect(file.buffer);
  if (!ext) {
    throw notValid('The recording must be a WebM, Ogg, MP4, WAV or MP3 audio file.');
  }
  const version = crypto.randomBytes(8).toString('hex');
  const name = `${patchId}-${version}.${ext}`;
  fs.mkdirSync(root(), { recursive: true, mode: 0o775 });
  fs.writeFileSync(filePath(name), file.buffer, { mode: 0o664 });
  return { name, type: TYPES[ext], version, size: file.buffer.length };
};

/** Deletes a stored recording (not an error when it is gone). */
const remove = previewAudio => {
  const file = previewAudio && filePath(previewAudio.name);
  if (file) {
    fs.rmSync(file, { force: true });
  }
};

/** The URL path the preview is served from, with the version so a new one is not served from a cache. */
const urlFor = patch => (patch.previewAudio && patch.previewAudio.version
  ? `/api/patch/${patch._id}/preview-audio?v=${patch.previewAudio.version}`
  : undefined);

module.exports = { detect, filePath, store, remove, urlFor, TYPES };
