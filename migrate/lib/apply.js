'use strict';

/**
 * Compares a plan (plan.js) with what the target holds and lists the changes; with `apply`, makes them. A change
 * is only listed when the target differs, so a second run with the same source lists none.
 *
 * Order when applying: source files, builds, users, then patches, so a patch is never stored before the files
 * its URLs name. Files are written to a temporary name in the same directory and renamed, with the source file's
 * modification time (the API shows a build's time as "last updated").
 *
 * Users are only created, or get the WordPress display name while nobody has signed in as them yet: once a user
 * has signed in, their name comes from the sign-in claims and the migration leaves it alone. Patches in the
 * target that are not in the dump are kept and counted.
 */

const fs = require('fs');
const path = require('path');

const { equal } = require('./values');

const sameFile = (a, b) => {
  let sa;
  let sb;
  try {
    sa = fs.statSync(a);
    sb = fs.statSync(b);
  } catch (e) {
    return false;
  }
  if (!sb.isFile() || sa.size !== sb.size) {
    return false;
  }
  return fs.readFileSync(a).equals(fs.readFileSync(b));
};

const copy = (from, to) => {
  const dir = path.dirname(to);
  fs.mkdirSync(dir, { recursive: true, mode: 0o775 });
  const tmp = path.join(dir, `.${path.basename(to)}.migrate-${process.pid}`);
  fs.copyFileSync(from, tmp);
  fs.chmodSync(tmp, 0o664);
  const stat = fs.statSync(from);
  fs.utimesSync(tmp, stat.atime, stat.mtime);
  fs.renameSync(tmp, to);
};

/**
 * @param {Object} plan
 * @param {Object} target - { store, dirs: { uploads, sysex, js, c } } (a dir may be null: treated as empty)
 * @param {{apply?: boolean, now?: Date, log?: function(string)}} options
 * @return {Promise<{changes: Array<Object>, kept: number}>}
 */
const run = async (plan, target, options = {}) => {
  const apply = !!options.apply;
  const log = options.log || (() => {});
  const now = options.now || new Date();
  const changes = [];
  const record = (type, action, what) => {
    changes.push({ type, action, what });
    log(`${apply ? 'did ' : 'would '}${action} ${type} ${what}`);
  };

  // Files and builds.
  const seen = new Set();
  const copies = plan.files.concat(plan.builds);
  for (const item of copies) {
    const key = `${item.area}:${item.rel}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const dir = target.dirs[item.area];
    if (!dir) {
      if (apply) {
        throw new Error(`No target directory for ${item.area}.`);
      }
      record(item.area === 'uploads' ? 'file' : 'build', 'copy', `${item.area}/${item.rel}`);
      continue;
    }
    const to = path.join(dir, item.rel);
    if (sameFile(item.from, to)) {
      continue;
    }
    record(item.area === 'uploads' ? 'file' : 'build', fs.existsSync(to) ? 'replace' : 'copy', `${item.area}/${item.rel}`);
    if (apply) {
      copy(item.from, to);
    }
  }

  // Users.
  for (const user of plan.users) {
    const existing = await target.store.findUser(user.wpUserId);
    if (!existing) {
      record('user', 'insert', `${user.wpUserId} ${JSON.stringify(user.displayName)}`);
      if (apply) {
        await target.store.insertUser({
          wpUserId: user.wpUserId,
          displayName: user.displayName,
          isAdmin: false,
          identities: [],
          createdAt: now,
        });
      }
    } else if ((existing.identities || []).length === 0 && existing.displayName !== user.displayName) {
      record('user', 'update', `${user.wpUserId} displayName ${JSON.stringify(existing.displayName)} -> ${JSON.stringify(user.displayName)}`);
      if (apply) {
        await target.store.setUserDisplayName(user.wpUserId, user.displayName);
      }
    }
  }

  // Patches.
  for (const patch of plan.patches) {
    const existing = await target.store.findPatch(patch.id);
    const what = `${patch.id} ${patch.seoName || JSON.stringify(patch.name)}${patch.notes.length ? ` (${patch.notes.join('; ')})` : ''}`;
    if (!existing) {
      record('patch', 'insert', what);
      if (apply) {
        await target.store.insertPatch(patch.doc);
      }
    } else if (!equal(existing, patch.doc)) {
      const fields = [ ...new Set(Object.keys(existing).concat(Object.keys(patch.doc))) ]
        .filter(k => !equal(existing[k], patch.doc[k]));
      record('patch', 'replace', `${what} [differs in: ${fields.join(', ')}]`);
      if (apply) {
        await target.store.replacePatch(patch.doc);
      }
    }
  }

  const planned = new Set(plan.patches.map(p => p.id));
  const kept = (await target.store.patchIds()).filter(id => !planned.has(id)).length;
  return { changes, kept };
};

module.exports = { run };
