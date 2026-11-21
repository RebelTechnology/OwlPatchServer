'use strict';

/**
 * What the live API (OwlServer web/api) answers for a dump, worked out from the old documents themselves, so the
 * parity check does not trust the migration's own output. Each function follows the old code it names, with the
 * changes the new site makes on purpose (migrate/README.md, "What parity allows"):
 *
 *   - lists are for an anonymous caller and leave unpublished patches out (the private-patch policy; the old GET /patches listed
 *     every patch);
 *   - the `author.wordpressId` filter matches (docs/bugfixes.md: it never matched before);
 *   - one star per user (the migration's dedupe), source URLs moved to the API (checked file by file).
 *
 * `users` is the WordPress users file (Map id -> display name): what XML-RPC getUserInfoBatch returned.
 */

const path = require('path');
const fs = require('fs');

const { isPlainObject } = require('./values');
const urls = require('./urls');

const wpIdOf = author => {
  if (!isPlainObject(author)) {
    return null;
  }
  const v = author.wordpressId;
  if (Number.isInteger(v) && v > 0) {
    return v;
  }
  if (typeof v === 'string' && /^\d+$/.test(v) && parseInt(v, 10) > 0) {
    return parseInt(v, 10);
  }
  return null;
};

/** MongoDB's `$toLower` (ASCII only) and its string order (UTF-8 bytes): the order of the old `find`. */
const mongoKey = name => Buffer.from(String(name === undefined || name === null ? '' : name).replace(/[A-Z]/g, c => c.toLowerCase()), 'utf8');
const mongoCompare = (a, b) => Buffer.compare(mongoKey(a), mongoKey(b));

/** The old JavaScript sort of /authors (models/author.js): toLowerCase, `<`. */
const jsLowerCompare = (a, b) => {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

const isPublished = doc => doc.published === true;

/** models/patch.js find(): ids of GET /patches?<filters> for an anonymous caller. */
const list = (docs, filters = {}) => docs
  .filter(isPublished)
  .filter(doc => {
    if (typeof filters['author.name'] === 'string' && filters['author.name']) {
      if (!isPlainObject(doc.author) || doc.author.name !== filters['author.name']) {
        return false;
      }
    }
    if (typeof filters['author.wordpressId'] === 'string' && filters['author.wordpressId']) {
      if (wpIdOf(doc.author) === null || String(wpIdOf(doc.author)) !== filters['author.wordpressId']) {
        return false;
      }
    }
    return true;
  })
  .sort((a, b) => mongoCompare(a.name, b.name));

/** models/author.js getAll(): [{ name, wordpressId? }]. */
const authors = (docs, users, onlyForPublicPatches = true) => {
  const wpIds = [];
  const names = {};
  docs.filter(doc => !onlyForPublicPatches || isPublished(doc)).forEach(doc => {
    if (isPlainObject(doc.author)) {
      if (doc.author.wordpressId) {
        const id = wpIdOf(doc.author);
        if (id !== null && !wpIds.includes(id)) {
          wpIds.push(id);
        }
      } else {
        names[doc.author.name] = true;
      }
    }
  });
  const result = Object.keys(names).map(name => ({ name }));
  wpIds.filter(id => users.has(id)).forEach(id => result.push({ name: users.get(id), wordpressId: id }));
  return result.sort((a, b) => jsLowerCompare(a.name, b.name));
};

/** models/tag.js getAll(). */
const tags = (docs, onlyForPublicPatches = true) => {
  const set = new Set();
  docs.filter(doc => !onlyForPublicPatches || isPublished(doc)).forEach(doc => {
    (Array.isArray(doc.tags) ? doc.tags : []).forEach(tag => set.add(tag));
  });
  return [ ...set ].sort(mongoCompare);
};

/** The author name a patch page shows (routes/patch.js processPatch). */
const authorName = (doc, users) => {
  const id = wpIdOf(doc.author);
  if (id !== null && users.has(id)) {
    return users.get(id);
  }
  return isPlainObject(doc.author) ? doc.author.name : undefined;
};

/** The builds of a patch on the old site (lib/patch-build.js getInfo, JS_BUILD_TYPE=min), as files of the source. */
const builds = (doc, root) => {
  const seo = doc.seoName;
  const id = doc._id.hex;
  const at = rel => (typeof seo === 'string' && /^[A-Za-z0-9_]+$/.test(seo) ? path.join(root, rel) : null);
  const files = { sysex: at(path.join('sysex', `${seo}.syx`)), js: at(path.join('js', `${seo}.min.js`)), c: at(path.join('c', id, `${seo}.zip`)) };
  Object.keys(files).forEach(k => {
    if (!files[k] || !fs.existsSync(files[k])) {
      files[k] = null;
    }
  });
  return files;
};

/** The file the old site served for an upload URL (the plugin's directory, else the patch's), or null. */
const uploadFile = (doc, c, root) => {
  const base = path.join(root, 'patch-files');
  const candidates = [ path.join(c.dir, c.name), path.join(doc._id.hex, c.name) ];
  const found = candidates.find(rel => !rel.split(path.sep).includes('..') && fs.existsSync(path.join(base, rel)) && fs.statSync(path.join(base, rel)).isFile());
  return found ? path.join(base, found) : null;
};

/** One star per user, the earliest time: Map userId -> timeStamp. */
const stars = doc => {
  const out = new Map();
  (Array.isArray(doc.starList) ? doc.starList : []).forEach(star => {
    const id = isPlainObject(star) ? wpIdOf({ wordpressId: star.userId }) : null;
    if (id === null) {
      return;
    }
    const t = typeof star.timeStamp === 'number' ? star.timeStamp : undefined;
    if (!out.has(id)) {
      out.set(id, t);
    } else if (t !== undefined && (out.get(id) === undefined || t < out.get(id))) {
      out.set(id, t);
    }
  });
  return out;
};

module.exports = { list, authors, tags, authorName, builds, uploadFile, stars, wpIdOf, mongoCompare, jsLowerCompare, classify: urls.classify };
