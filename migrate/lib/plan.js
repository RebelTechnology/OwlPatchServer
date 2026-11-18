'use strict';

/**
 * What the migration wants the new site to hold, worked out from the source alone (no target is read here):
 *
 *   patches  every patch of the dump, changed only where the new API needs it:
 *            - uploaded source URLs (`github[]`) rewritten to `/api/patch/<patchId>/files/<name>`;
 *            - `starList` reduced to one star per `userId` (the earliest), entries without a user id dropped,
 *              digit-string user ids made numbers (the pre-fix star guard let a user star more than once);
 *            - `author.wordpressId` made a number when it is a digit string;
 *            - an `_id` stored as a 24-hex string made an ObjectId.
 *            Every other field is kept as it is.
 *   users    one per WordPress user id that is an author or a starrer and is in the WordPress users file:
 *            { wpUserId, displayName } (docs/api.md, "Users")
 *   files    each uploaded source to copy to UPLOAD_PATH/<patchId>/<name>
 *   builds   each existing build to copy, to the same name below SYSEX_PATH, JS_PATH or C_PATH
 *
 * plus warnings (missing files, unknown authors, URLs left as they were) and what in the source belongs to no
 * patch (orphans, not copied).
 */

const fs = require('fs');
const path = require('path');

const { ObjectId, clone, isPlainObject } = require('./values');
const urls = require('./urls');
const { walk } = require('./source');

const SEO_NAME = /^[A-Za-z0-9_]+$/;

const isFile = file => {
  try {
    return fs.statSync(file).isFile();
  } catch (e) {
    return false;
  }
};

const userIdOf = value => {
  if (Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value) && parseInt(value, 10) > 0) {
    return parseInt(value, 10);
  }
  return null;
};

/** One star per user, the earliest; returns { list, dropped, duplicates, converted } or null when unchanged. */
const dedupeStars = starList => {
  if (!Array.isArray(starList)) {
    return null;
  }
  const out = [];
  const at = new Map();
  let dropped = 0;
  let duplicates = 0;
  let converted = 0;
  starList.forEach(star => {
    const userId = isPlainObject(star) ? userIdOf(star.userId) : null;
    if (userId === null) {
      dropped++;
      return;
    }
    if (star.userId !== userId) {
      converted++;
    }
    const entry = Object.assign({}, clone(star), { userId });
    if (at.has(userId)) {
      duplicates++;
      const kept = out[at.get(userId)];
      if (typeof entry.timeStamp === 'number' && (typeof kept.timeStamp !== 'number' || entry.timeStamp < kept.timeStamp)) {
        kept.timeStamp = entry.timeStamp;
      }
      return;
    }
    at.set(userId, out.length);
    out.push(entry);
  });
  if (!dropped && !duplicates && !converted) {
    return null;
  }
  return { list: out, dropped, duplicates, converted };
};

/**
 * @param {Object} source - from source.load(): { root, docs, users }
 * @return {Object} the plan
 */
const make = source => {
  const root = source.root;
  const uploadsRoot = path.join(root, 'patch-files');
  const warnings = [];
  const patches = [];
  const files = [];
  const builds = [];
  const claimedUploads = new Set();
  const claimedBuilds = new Set();
  const seenIds = new Set();
  const authorIds = new Set();
  const starIds = new Set();
  const stats = { starsRemoved: 0, urlsRewritten: 0, sourcesMissing: 0, idsConverted: 0 };

  source.docs.forEach((original, index) => {
    const doc = clone(original);
    const notes = [];
    let id = doc._id;
    if (typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id)) {
      id = new ObjectId(id);
      doc._id = id;
      notes.push('_id: string made an ObjectId');
    }
    if (!(id instanceof ObjectId)) {
      warnings.push(`document ${index + 1} (${JSON.stringify(doc.name)}): no ObjectId _id, skipped`);
      return;
    }
    const hex = id.hex;
    if (seenIds.has(hex)) {
      warnings.push(`patch ${hex}: twice in the dump, the second copy skipped`);
      return;
    }
    seenIds.add(hex);
    const label = `patch ${hex} (${doc.seoName || doc.name})`;
    if (doc.published !== undefined && typeof doc.published !== 'boolean') {
      // The new lists (and the old author and tag lists) match `published: true` exactly; the value is kept.
      warnings.push(`${label}: published is ${JSON.stringify(doc.published)}, not a boolean; kept (lists show only published: true)`);
    }

    // The author.
    if (isPlainObject(doc.author)) {
      const wp = doc.author.wordpressId;
      if (typeof wp === 'string' && userIdOf(wp) !== null) {
        doc.author.wordpressId = userIdOf(wp);
        notes.push('author.wordpressId: string made a number');
        stats.idsConverted++;
      }
      if (userIdOf(doc.author.wordpressId) !== null) {
        authorIds.add(doc.author.wordpressId);
      }
    } else {
      warnings.push(`${label}: no author`);
    }

    // Stars.
    const stars = dedupeStars(doc.starList);
    if (stars) {
      doc.starList = stars.list;
      const bits = [];
      if (stars.duplicates) {
        bits.push(`${stars.duplicates} duplicate star(s) removed`);
      }
      if (stars.dropped) {
        bits.push(`${stars.dropped} star(s) without a user id dropped`);
      }
      if (stars.converted) {
        bits.push(`${stars.converted} star user id(s) made numbers`);
      }
      notes.push(`starList: ${bits.join(', ')}`);
      stats.starsRemoved += stars.duplicates + stars.dropped;
    }
    (Array.isArray(doc.starList) ? doc.starList : []).forEach(star => {
      if (isPlainObject(star) && userIdOf(star.userId) !== null) {
        starIds.add(userIdOf(star.userId));
      }
    });

    // Sources.
    if (Array.isArray(doc.github)) {
      const taken = new Map(); // new name -> the source file it holds
      doc.github.forEach(url => {
        const c = urls.classify(url);
        if (c.kind === 'api' && c.dir === hex) {
          taken.set(c.name, `api:${c.name}`);
        }
      });
      const rewritten = new Map(); // old URL -> new path, so a URL listed twice maps to one file
      doc.github = doc.github.map((url, i) => {
        const c = urls.classify(url);
        if (c.kind === 'github') {
          return url;
        }
        if (c.kind === 'api') {
          if (c.dir !== hex) {
            warnings.push(`${label}: source ${url} points at another directory, kept`);
          }
          return url;
        }
        if (c.kind === 'other') {
          warnings.push(`${label}: source ${JSON.stringify(url)} is neither an upload nor a GitHub blob URL, kept`);
          return url;
        }
        if (rewritten.has(url)) {
          return rewritten.get(url);
        }
        // Where the file is: its own directory, else (the clean-up moved it) the patch's.
        const candidates = [ path.join(c.dir, c.name) ];
        if (c.dir !== hex) {
          candidates.push(path.join(hex, c.name));
        }
        const found = candidates.find(rel => !rel.split(path.sep).includes('..') && isFile(path.join(uploadsRoot, rel)));
        const holder = found || `missing:${c.dir}/${c.name}`;
        let name = urls.sanitizeName(c.name) || `source_${i + 1}`;
        for (let n = 2; taken.has(name) && taken.get(name) !== holder; n++) {
          name = urls.withSuffix(urls.sanitizeName(c.name) || `source_${i + 1}`, n);
        }
        taken.set(name, holder);
        const target = urls.apiPath(hex, name);
        rewritten.set(url, target);
        stats.urlsRewritten++;
        if (found) {
          claimedUploads.add(found);
          files.push({ patchId: hex, url, path: target, from: path.join(uploadsRoot, found), area: 'uploads', rel: path.join(hex, name) });
        } else {
          stats.sourcesMissing++;
          warnings.push(`${label}: source file ${c.dir}/${c.name} is not in patch-files (the live site cannot serve it either); URL rewritten, nothing copied`);
        }
        if (name !== c.name) {
          notes.push(`source ${c.name} stored as ${name}`);
        }
        return target;
      });
      if (rewritten.size) {
        notes.push(`github: ${rewritten.size} upload URL(s) rewritten`);
      }
    }

    // Builds.
    const seo = doc.seoName;
    if (typeof seo === 'string' && SEO_NAME.test(seo)) {
      [
        [ 'sysex', 'sysex', `${seo}.syx` ],
        [ 'js', 'js', `${seo}.min.js` ],
        [ 'js', 'js', `${seo}.js` ],
        [ 'c', 'c', path.join(hex, `${seo}.zip`) ],
      ].forEach(([ area, dir, rel ]) => {
        const from = path.join(root, dir, rel);
        if (isFile(from)) {
          claimedBuilds.add(path.join(dir, rel));
          builds.push({ patchId: hex, area, rel, from });
        }
      });
    } else {
      warnings.push(`${label}: no usable seoName, so no builds`);
    }

    patches.push({ id: hex, seoName: seo, name: doc.name, doc, original, notes });
  });

  // Users.
  const users = [];
  const missingAuthors = [];
  let missingStarrers = 0;
  [ ...new Set([ ...authorIds, ...starIds ]) ].sort((a, b) => a - b).forEach(wpUserId => {
    if (source.users.has(wpUserId)) {
      users.push({ wpUserId, displayName: source.users.get(wpUserId) || `User ${wpUserId}` });
    } else if (authorIds.has(wpUserId)) {
      missingAuthors.push(wpUserId);
    } else {
      missingStarrers++;
    }
  });
  if (missingAuthors.length) {
    warnings.push(`author id(s) not in the WordPress users file, no user made (their patches show no author name, as on the live site): ${missingAuthors.join(', ')}`);
  }
  if (missingStarrers) {
    warnings.push(`${missingStarrers} starrer id(s) not in the WordPress users file, no user made (their stars are kept)`);
  }

  // What belongs to no patch.
  const orphans = {
    uploads: walk(uploadsRoot).map(f => path.relative(uploadsRoot, f)).filter(rel => !claimedUploads.has(rel)),
    builds: [ 'sysex', 'js', 'c' ]
      .flatMap(dir => walk(path.join(root, dir)).map(f => path.relative(root, f)))
      .filter(rel => !claimedBuilds.has(rel)),
  };

  return { patches, users, files, builds, warnings, orphans, stats };
};

module.exports = { make, dedupeStars };
