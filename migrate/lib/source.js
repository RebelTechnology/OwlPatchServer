'use strict';

/**
 * The copy of the live data the migration reads (migrate/README.md, "Layout"):
 *
 *   <source>/dump/...            the patches collection: mongodump's patches.bson (at any depth, e.g.
 *                                dump/owl/patches.bson) or mongoexport's patches.json; exactly one
 *   <source>/wp-users.json       WordPress users: [{ "ID": 7, "display_name": "..." }] (wp-cli), or
 *   <source>/wp-users.tsv        "ID<TAB>display_name" lines (mysql --batch, with or without the header)
 *   <source>/patch-files/<dir>/<name>     wp-content/uploads/patch-files
 *   <source>/sysex/<seoName>.syx          the builds: the live API's SYSEX_PATH, JS_PATH and C_PATH (patch-builder's
 *   <source>/js/<seoName>.min.js          build/, build-js/ and build-c/)
 *   <source>/c/<patchId>/<seoName>.zip
 */

const fs = require('fs');
const path = require('path');

const { decodeAll } = require('./bson');
const { parseAll } = require('./ejson');

class SourceError extends Error {}

const walk = dir => {
  let out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return out;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out = out.concat(walk(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  });
  return out;
};

/** The dump file below <source>/dump. */
const findDump = source => {
  const dir = path.join(source, 'dump');
  const candidates = walk(dir).filter(f => /\.(bson|json)$/i.test(f) && !/\.metadata\.json$/i.test(f));
  if (!candidates.length) {
    throw new SourceError(`No dump found: expected ${dir}/.../patches.bson or ${dir}/patches.json.`);
  }
  if (candidates.length > 1) {
    const patches = candidates.filter(f => /^patches\.(bson|json)$/i.test(path.basename(f)));
    if (patches.length === 1) {
      return patches[0];
    }
    throw new SourceError(`More than one dump below ${dir} (${candidates.map(f => path.relative(source, f)).join(', ')}); name one with --dump.`);
  }
  return candidates[0];
};

/** The documents of a dump file, `.bson` (mongodump) or `.json` (mongoexport). */
const readDump = file => {
  const data = fs.readFileSync(file);
  if (/\.bson$/i.test(file)) {
    return decodeAll(data);
  }
  return parseAll(data.toString('utf8'));
};

const unescapeMysql = text => text.replace(/\\([\\tn0])/g, (m, c) => ({ '\\': '\\', t: '\t', n: '\n', 0: '\0' })[c]);

/** WordPress users: Map wpUserId (number) -> display name. */
const readUsers = file => {
  const users = new Map();
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const add = (id, name, where) => {
    const n = typeof id === 'number' ? id : /^\s*\d+\s*$/.test(String(id)) ? parseInt(id, 10) : NaN;
    if (!Number.isInteger(n) || n <= 0) {
      throw new SourceError(`${file}: bad user ID ${JSON.stringify(id)} (${where}).`);
    }
    users.set(n, typeof name === 'string' ? name : '');
  };
  if (/\.json$/i.test(file)) {
    let list;
    try {
      list = JSON.parse(text);
    } catch (e) {
      throw new SourceError(`${file}: not JSON (${e.message}).`);
    }
    if (!Array.isArray(list)) {
      throw new SourceError(`${file}: expected an array of { ID, display_name }.`);
    }
    list.forEach((u, i) => add(u && (u.ID !== undefined ? u.ID : u.id), u && u.display_name, `entry ${i + 1}`));
  } else {
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) {
        return;
      }
      const tab = line.indexOf('\t');
      const id = tab < 0 ? line : line.slice(0, tab);
      if (i === 0 && !/^\s*\d+\s*$/.test(id)) {
        return; // the header line
      }
      add(id, tab < 0 ? '' : unescapeMysql(line.slice(tab + 1)), `line ${i + 1}`);
    });
  }
  return users;
};

const findUsers = source => {
  const found = [ 'wp-users.json', 'wp-users.tsv' ].map(n => path.join(source, n)).filter(f => fs.existsSync(f));
  if (!found.length) {
    throw new SourceError(`No WordPress users file: expected ${source}/wp-users.json or ${source}/wp-users.tsv.`);
  }
  if (found.length > 1) {
    throw new SourceError(`Both ${found.join(' and ')} exist; keep one.`);
  }
  return found[0];
};

/**
 * Loads a source directory: { docs, users, dumpFile, usersFile, root }.
 *
 * @param {string} root
 * @param {{dump?: string, users?: string}} options - explicit files instead of the ones in the layout
 */
const load = (root, options = {}) => {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new SourceError(`Source directory ${root} not found.`);
  }
  const dumpFile = options.dump || findDump(root);
  const usersFile = options.users || findUsers(root);
  return { root, dumpFile, usersFile, docs: readDump(dumpFile), users: readUsers(usersFile) };
};

module.exports = { load, readDump, readUsers, findDump, walk, SourceError };
