#!/usr/bin/env node
'use strict';

/**
 * Auto-populate a patch-type tag on every patch, from the patch's compilation type.
 * Dry run unless --apply. Idempotent: adds the tag only if missing ($addToSet), never
 * removes or changes any other tag, so a second run reports changes=0.
 *
 *   node migrate/tag-by-type.js [--apply] [--published-only] [--mongo URL] [--collection NAME] [--quiet]
 *
 *   --apply            write; without it nothing is written (dry run)
 *   --published-only   only patches with published === true (default: every patch)
 *   --mongo URL        MongoDB connection string [MONGO_CONNECTION_STRING]
 *   --collection NAME  the patches collection [MONGO_COLLECTION, else "patches"]
 *   --quiet            no line per change
 *
 * Run inside the API container, where the API's own env and node_modules are present:
 *   compose run --rm --no-deps -T api node /app/migrate/tag-by-type.js            # dry run
 *   compose run --rm --no-deps -T api node /app/migrate/tag-by-type.js --apply    # write
 * (use the same `compose run ... api node /migrate/...` invocation your migration used.)
 *
 * The type is resolved with the API's own logic (lib/patch-build.js compilationTypeOf):
 * the stored `compilationType` when it is one of gen/maximilian/heavy/faust/pd/soul,
 * otherwise the main source file's extension (.dsp=faust, .pd=pd, .soul/.soulpatch=soul,
 * else cpp). The main source file is the basename of the patch's first `github` entry,
 * exactly as the build takes files[0].name.
 *
 * Prints one line per change and last:
 *   SUMMARY mode=<dry-run|apply> patches=N tagged=N already=N untyped=N <per-tag counts>
 * Exit 0, 1 on error, 2 on a usage error.
 */

// Type resolution copied VERBATIM from api/lib/patch-build.js (extension, compilationTypeOf),
// inlined so this script depends only on `monk` and not on the API's config/compiler require
// chain (patch-build.js requires ./config, which throws without the API's full env). Keep these
// two functions byte-for-byte in sync with patch-build.js: they decide the type, so the tag.
const extension = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

const compilationTypeOf = (patch, mainFile) => {
  const stored = typeof patch.compilationType === 'string' ? patch.compilationType.toLowerCase() : '';
  if ([ 'gen', 'maximilian', 'heavy', 'faust', 'pd', 'soul' ].includes(stored)) {
    return stored;
  }
  switch (extension(mainFile)) {
    case 'dsp': return 'faust';
    case 'pd': return 'pd';
    case 'soul':
    case 'soulpatch': return 'soul';
    default: return 'cpp';
  }
};

// compilationType (as resolved) -> the display tag, matching the live tag vocabulary at
// https://patch.rebeltech.org/api/tags (Faust, Pure Data and MaxMSP already exist there;
// C++, SOUL and Maximilian are introduced by this run).
//
// `pd` and `heavy` are the same thing to a user: a Pure Data (.pd) patch compiled through
// Heavy/hvcc (the compiler matrix builds both A-pd and A-heavy from the same HeavyTest.pd).
// `heavy` is the older label, `pd` the newer one, so both map to the single "Pure Data" tag;
// there is no separate "Heavy" user tag.
const TAG_BY_TYPE = {
  cpp:        'C++',
  pd:         'Pure Data',
  heavy:      'Pure Data',
  gen:        'MaxMSP',
  faust:      'Faust',
  soul:       'SOUL',
  maximilian: 'Maximilian',
};

const usage = message => {
  if (message) {
    process.stderr.write(`tag-by-type: ${message}\n`);
  }
  process.stderr.write('usage: node migrate/tag-by-type.js [--apply] [--published-only] [--mongo URL] [--collection NAME] [--quiet]\n');
  process.exit(2);
};

const parseArgs = argv => {
  const opts = { apply: false, publishedOnly: false, quiet: false };
  const valued = { '--mongo': 'mongo', '--collection': 'collection' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') {
      opts.apply = true;
    } else if (arg === '--published-only') {
      opts.publishedOnly = true;
    } else if (arg === '--quiet') {
      opts.quiet = true;
    } else if (valued[arg]) {
      if (i + 1 >= argv.length) {
        usage(`${arg} needs a value`);
      }
      opts[valued[arg]] = argv[++i];
    } else {
      usage(`unknown argument ${arg}`);
    }
  }
  return opts;
};

/**
 * The main source file's name for a stored patch: the basename of its first `github` entry.
 * Every stored source URL (API upload, legacy upload, or a GitHub blob) ends in the file name,
 * so the last path segment is the file name the build would use as files[0].name. Returns ''
 * when the patch has no source URL, which makes compilationTypeOf fall back to the stored type
 * (or cpp).
 */
const mainFileName = patch => {
  const urls = Array.isArray(patch.github) ? patch.github : [];
  if (!urls.length || typeof urls[0] !== 'string') {
    return '';
  }
  let last;
  try {
    last = decodeURIComponent(urls[0].split('?')[0].split('#')[0].split('/').pop() || '');
  } catch (e) {
    last = urls[0].split('?')[0].split('#')[0].split('/').pop() || '';
  }
  return last;
};

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  const url = opts.mongo || process.env.MONGO_CONNECTION_STRING;
  const collectionName = opts.collection || process.env.MONGO_COLLECTION || 'patches';
  if (!url) {
    usage('no MongoDB connection string (--mongo or MONGO_CONNECTION_STRING)');
  }

  const monk = require('monk');
  const db = monk(url);
  const patches = db.get(collectionName);

  const query = opts.publishedOnly ? { published: true } : {};
  const docs = await patches.find(query, { fields: { github: 1, compilationType: 1, tags: 1, name: 1 } });

  const perTag = {};
  let tagged = 0;
  let already = 0;
  let untyped = 0;

  for (const patch of docs) {
    const type = compilationTypeOf(patch, mainFileName(patch));
    const tag = TAG_BY_TYPE[type];
    if (!tag) {
      // compilationTypeOf only ever returns a key of TAG_BY_TYPE, so this should not happen;
      // count it rather than guess a tag.
      untyped++;
      process.stderr.write(`tag-by-type: ${patch._id} resolved to unknown type ${JSON.stringify(type)}\n`);
      continue;
    }
    const tags = Array.isArray(patch.tags) ? patch.tags : [];
    if (tags.includes(tag)) {
      already++;
      continue;
    }
    perTag[tag] = (perTag[tag] || 0) + 1;
    tagged++;
    if (!opts.quiet) {
      process.stdout.write(`${opts.apply ? 'tag' : 'would tag'} ${patch._id} (${type}) += ${JSON.stringify(tag)}  [${JSON.stringify(patch.name)}]\n`);
    }
    if (opts.apply) {
      await patches.update({ _id: patch._id }, { $addToSet: { tags: tag } }, { multi: false });
    }
  }

  const perTagStr = Object.keys(perTag).sort().map(t => `${t}=${perTag[t]}`).join(' ');
  process.stdout.write(`SUMMARY mode=${opts.apply ? 'apply' : 'dry-run'} patches=${docs.length} tagged=${tagged} already=${already} untyped=${untyped}${perTagStr ? ' ' + perTagStr : ''}\n`);

  await db.close();
};

main().catch(err => {
  process.stderr.write(`tag-by-type: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
