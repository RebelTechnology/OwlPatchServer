#!/usr/bin/env node
'use strict';

/**
 * DEL6: loads a copy of the live patch library into the new site. Dry run unless --apply. See migrate/README.md.
 *
 *   node migrate/migrate.js --source DIR [--apply] [options]
 *
 *   --source DIR       the copy of the live data (README.md, "Layout")
 *   --dump FILE        the dump file, instead of the one found below DIR/dump
 *   --users FILE       the WordPress users file, instead of DIR/wp-users.json or .tsv
 *   --mongo URL        the new site's MongoDB [MONGO_CONNECTION_STRING]
 *   --collection NAME  the patches collection [MONGO_COLLECTION, else patches]
 *   --no-mongo         compare with an empty database (dry run only; no database needed)
 *   --data DIR         the API's data directory: DIR/patch-files, DIR/build, DIR/build-js, DIR/build-c
 *   --uploads, --sysex, --js, --c DIR   each on its own [UPLOAD_PATH, SYSEX_PATH, JS_PATH, C_PATH]
 *   --apply            write; without it nothing is written
 *   --quiet            no line per change
 *
 * Run inside the API container (`compose run api ...`, README.md), the defaults are the API's own settings.
 * Prints one line per change, the warnings, and last a line
 *   SUMMARY mode=<dry-run|apply> changes=N patch=N user=N file=N build=N warnings=N kept=N
 * A second run with the same source prints changes=0. Exit status 0, 1 on an error (the run stops there; running
 * it again carries on, as everything already done is unchanged), 2 on a usage error.
 */

const path = require('path');

const source = require('./lib/source');
const plan = require('./lib/plan');
const store = require('./lib/store');
const apply = require('./lib/apply');

const usage = message => {
  if (message) {
    process.stderr.write(`migrate: ${message}\n`);
  }
  process.stderr.write('usage: node migrate/migrate.js --source DIR [--apply] [--dump FILE] [--users FILE] [--mongo URL | --no-mongo] [--collection NAME] [--data DIR | --uploads DIR --sysex DIR --js DIR --c DIR] [--quiet]\n');
  process.exit(2);
};

const parseArgs = argv => {
  const opts = { apply: false, quiet: false, noMongo: false };
  const valued = [ 'source', 'dump', 'users', 'mongo', 'collection', 'data', 'uploads', 'sysex', 'js', 'c' ];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const name = arg.replace(/^--/, '');
    if (arg === '--apply') {
      opts.apply = true;
    } else if (arg === '--quiet') {
      opts.quiet = true;
    } else if (arg === '--no-mongo') {
      opts.noMongo = true;
    } else if (arg.startsWith('--') && valued.includes(name)) {
      if (i + 1 >= argv.length) {
        usage(`${arg} needs a value`);
      }
      opts[name] = argv[++i];
    } else {
      usage(`unknown argument ${arg}`);
    }
  }
  if (!opts.source) {
    usage('--source is required');
  }
  return opts;
};

const redact = url => url.replace(/\/\/[^@/]*@/, '//***@');

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  const env = process.env;
  const out = line => process.stdout.write(`${line}\n`);

  const src = source.load(path.resolve(opts.source), {
    dump: opts.dump && path.resolve(opts.dump),
    users: opts.users && path.resolve(opts.users),
  });
  out(`migrate: source ${src.root}: ${src.docs.length} patch document(s) in ${path.relative(src.root, src.dumpFile) || src.dumpFile}, ${src.users.size} WordPress user(s) in ${path.relative(src.root, src.usersFile) || src.usersFile}`);

  const fromData = sub => (opts.data ? path.resolve(opts.data, sub) : null);
  const dirs = {
    uploads: opts.uploads || fromData('patch-files') || env.UPLOAD_PATH || null,
    sysex: opts.sysex || fromData('build') || env.SYSEX_PATH || null,
    js: opts.js || fromData('build-js') || env.JS_PATH || null,
    c: opts.c || fromData('build-c') || env.C_PATH || null,
  };
  Object.keys(dirs).forEach(k => {
    dirs[k] = dirs[k] && path.resolve(dirs[k]);
  });

  const mongoUrl = opts.noMongo ? null : (opts.mongo || env.MONGO_CONNECTION_STRING || null);
  const collection = opts.collection || env.MONGO_COLLECTION || 'patches';
  if (opts.apply) {
    if (!mongoUrl) {
      usage('--apply needs a database: --mongo URL or MONGO_CONNECTION_STRING');
    }
    const unset = Object.keys(dirs).filter(k => !dirs[k]);
    if (unset.length) {
      usage(`--apply needs the target directories (${unset.join(', ')}): --data DIR, or --uploads/--sysex/--js/--c, or the API's environment`);
    }
  }
  if (!mongoUrl && !opts.noMongo) {
    usage('no database: give --mongo URL (or MONGO_CONNECTION_STRING), or --no-mongo to compare with an empty one');
  }
  out(`migrate: target ${mongoUrl ? `${redact(mongoUrl)} collection ${collection}` : 'an empty database (--no-mongo)'}; ` +
    Object.keys(dirs).map(k => `${k} ${dirs[k] || '(none: treated as empty)'}`).join(', '));
  out(opts.apply ? 'migrate: APPLY: writing' : 'migrate: DRY RUN: nothing is written (--apply writes)');

  const wanted = plan.make(src);
  const target = { store: mongoUrl ? await store.mongo(mongoUrl, collection) : store.memory(), dirs };
  let result;
  try {
    result = await apply.run(wanted, target, { apply: opts.apply, log: opts.quiet ? null : out });
  } finally {
    await target.store.close();
  }

  wanted.warnings.forEach(w => out(`warning: ${w}`));
  const sample = list => list.slice(0, 10).join(', ') + (list.length > 10 ? `, ... (${list.length - 10} more)` : '');
  if (wanted.orphans.uploads.length) {
    out(`note: ${wanted.orphans.uploads.length} file(s) in patch-files belong to no patch's sources, not copied: ${sample(wanted.orphans.uploads)}`);
  }
  if (wanted.orphans.builds.length) {
    out(`note: ${wanted.orphans.builds.length} build file(s) belong to no patch, not copied: ${sample(wanted.orphans.builds)}`);
  }
  if (result.kept) {
    out(`note: ${result.kept} patch(es) in the target are not in the dump; kept as they are`);
  }
  const count = type => result.changes.filter(c => c.type === type).length;
  out(`SUMMARY mode=${opts.apply ? 'apply' : 'dry-run'} changes=${result.changes.length} patch=${count('patch')} user=${count('user')} ` +
    `file=${count('file')} build=${count('build')} warnings=${wanted.warnings.length} kept=${result.kept} ` +
    `patches=${wanted.patches.length} users=${wanted.users.length} sources=${wanted.files.length} builds=${wanted.builds.length}`);
};

main().catch(error => {
  process.stderr.write(`migrate: ${error && error.message ? error.message : error}\n`);
  process.exit(1);
});
