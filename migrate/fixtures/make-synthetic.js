#!/usr/bin/env node
'use strict';

/**
 * Writes migrate/fixtures/synthetic/: a small copy of "the live data" in the old schema (OwlServer web/api/models,
 * lib/patch-field-validators.js; uploads as owl-patch-uploader.php stores them; builds as patch-builder.php names
 * them), in the layout of migrate/README.md. Every path of the migration has a patch here; the comments say which.
 * The output is committed; run this again after changing it, then fixtures/make-bson.sh for the BSON copy.
 *
 *   node migrate/fixtures/make-synthetic.js
 */

const fs = require('fs');
const path = require('path');

const { ObjectId } = require('../lib/values');
const { stringify } = require('../lib/ejson');

const out = path.join(__dirname, 'synthetic');
const compilerFixtures = path.join(__dirname, '..', '..', 'compiler', 'test', 'fixtures');

const id = n => new ObjectId(`5a1b2c3d4e5f6071829300${n.toString(16).padStart(2, '0')}`);
const T = Date.UTC(2019, 4, 1);
const DAY = 24 * 3600 * 1000;
const params = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' },
];
const upload = (host, dir, name, protocol = 'https:') => `${protocol}//${host}/wp-content/uploads/patch-files/${dir}/${name}`;
const blob = file => `https://github.com/pingdynasty/OwlPatches/blob/master/${file}`;

const P = {};
[ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 ].forEach(n => {
  P[n] = id(n);
});
const dead = id(0xee); // a deleted patch: its uploads and build are still on disk

const base = (n, name, extra) => Object.assign({
  _id: P[n],
  name,
  seoName: name.replace(/[^a-z0-9]+/gi, '_'),
  author: { wordpressId: 7 },
  description: `${name}: a synthetic patch.`,
  instructions: 'Turn the knobs.',
  compilationType: 'cpp',
  inputs: 2,
  outputs: 2,
  parameters: params,
  soundcloud: [],
  github: [],
  tags: [],
  creationTimeUtc: T + n * DAY,
  published: true,
  downloadCount: n * 3,
  starList: [],
}, extra);

const patches = [
  // cpp, uploaded (the usual form: https, www.rebeltech.org, the patch's own directory), two files; the same
  // user starred it three times (the pre-fix star bug); SysEx and web builds. Recompiled by the parity check.
  base(1, 'Gain', {
    github: [ upload('www.rebeltech.org', P[1].hex, 'GainPatch.hpp'), upload('www.rebeltech.org', P[1].hex, 'GainCurve.h') ],
    parameters: [ { id: 0, name: 'Gain', io: 'input', type: 'float' } ],
    tags: [ 'utility', 'Gain' ],
    downloadCount: 12,
    starList: [
      { userId: 9, timeStamp: T + 10 * DAY },
      { userId: 9, timeStamp: T + 11 * DAY },
      { userId: 7, timeStamp: T + 12 * DAY },
      { userId: 9, timeStamp: T + 9 * DAY },
    ],
  }),
  // faust, uploaded on an old host over http, still in the tmp- directory (the clean-up never ran). Recompiled.
  base(2, 'FaustTest', {
    author: { wordpressId: 9 },
    compilationType: 'faust',
    inputs: 0,
    github: [ upload('hoxtonowl.com', 'tmp-0a1b2c3d4e', 'FaustTest.dsp', 'http:') ],
    tags: [ 'faust' ],
    starList: [ { userId: 12, timeStamp: T + 20 * DAY } ],
  }),
  // pd, GitHub source, unpublished (lists leave it out; its page stays reachable).
  base(3, 'Pd Drone', {
    compilationType: 'pd',
    github: [ blob('Drone.pd') ],
    published: false,
    tags: [ 'drone' ],
  }),
  // heavy, GitHub source; SysEx, web and Heavy C (.zip) builds.
  base(4, 'Heavy Bells', {
    author: { wordpressId: 9 },
    compilationType: 'heavy',
    github: [ blob('Bells.pd') ],
    tags: [ 'Synth' ],
  }),
  // gen, uploaded on staging; the URL names a tmp- directory but the file was moved to the patch's own; the
  // author is not in the WordPress users file.
  base(5, 'gen~ Echo', {
    author: { wordpressId: 11 },
    compilationType: 'gen',
    github: [ upload('staging.hoxtonowl.com', 'tmp-ffffeeee00', 'Echo.gendsp') ],
    tags: [ 'delay' ],
  }),
  // soul; file names that are not [A-Za-z0-9._-]: as uploaded (spaces, parentheses, not encoded) and encoded;
  // two of them reduce to the same name. Stars: a user id as a digit string, a duplicate, one without a user.
  base(6, 'Ärger Reverb', {
    compilationType: 'soul',
    github: [
      upload('www.rebeltech.org', P[6].hex, 'My Reverb (v2).soul'),
      upload('www.rebeltech.org', P[6].hex, 'Reverb%20Tail.soul'),
      upload('www.rebeltech.org', P[6].hex, 'Reverb_Tail.soul'),
    ],
    tags: [ 'reverb' ],
    starList: [
      { userId: '12', timeStamp: T + 30 * DAY },
      { timeStamp: T + 31 * DAY },
      { userId: 12, timeStamp: T + 32 * DAY },
      { userId: 7, timeStamp: T + 33 * DAY },
    ],
  }),
  // maximilian, www.github.com; a non-WordPress author (name only, as the old API user's patches); tags that
  // differ only in case.
  base(7, 'maxi Sine', {
    author: { name: 'OWL API' },
    compilationType: 'maximilian',
    github: [ 'https://www.github.com/pingdynasty/OwlPatches/blob/master/MaxiSine.cpp' ],
    tags: [ 'synth', 'Synth' ],
  }),
  // cpp, the oldest upload form (dev host, tmp<uniqid> directory) and the file is gone; unpublished; the author id
  // stored as a string; a creation time stored as a 64-bit integer.
  base(8, 'Legacy Chorus', {
    author: { wordpressId: '9' },
    github: [ upload('dev.rebeltech.org', 'tmp55f9a1bd53df71.81542285', 'Chorus2Patch.hpp', 'http:') ],
    published: false,
    creationTimeUtc: 1442000000000,
  }),
  // A document from before most fields existed: no github, no starList, no tags; author with both a name and an id.
  {
    _id: P[9],
    name: 'alpha',
    seoName: 'alpha',
    author: { name: 'Ada', wordpressId: 9 },
    description: 'An early patch.',
    instructions: 'None.',
    published: true,
    creationTimeUtc: T,
  },
  // cpp, the main file is the second entry: a GitHub file first, then an upload with an upper-case extension and
  // a space, listed twice; and a URL the old validator would refuse today (kept as it is).
  base(10, 'Zeta Mixed', {
    github: [
      blob('ZetaHelpers.h'),
      upload('www.rebeltech.org', P[10].hex, 'Main File.CPP'),
      upload('www.rebeltech.org', P[10].hex, 'Main File.CPP'),
      'https://example.com/zeta/Extra.hpp',
    ],
    tags: [ 'Zeta', 'utility' ],
    starList: [ { userId: 7, timeStamp: T + 40 * DAY } ],
  }),
];

const users = [
  { ID: 7, display_name: 'Martin Klang' },
  { ID: 9, display_name: 'Ada Lovelace' },
  { ID: 12, display_name: 'Grace Hopper' }, // stars only
  { ID: 13, display_name: 'Not An Author' }, // neither: not imported
];

const write = (rel, content) => {
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const fixture = (dir, name) => fs.readFileSync(path.join(compilerFixtures, dir, name));
const fake = name => `// ${name}: a synthetic source file of the migration fixtures; it is never compiled.\n`;

fs.rmSync(out, { recursive: true, force: true });
write('dump/patches.json', patches.map(stringify).join('\n') + '\n');
write('wp-users.json', JSON.stringify(users, null, 2) + '\n');

write(`patch-files/${P[1].hex}/GainPatch.hpp`, fixture('Gain', 'GainPatch.hpp'));
write(`patch-files/${P[1].hex}/GainCurve.h`, fixture('Gain', 'GainCurve.h'));
write('patch-files/tmp-0a1b2c3d4e/FaustTest.dsp', fixture('Faust', 'FaustTest.dsp'));
write(`patch-files/${P[5].hex}/Echo.gendsp`, fake('Echo.gendsp'));
write(`patch-files/${P[6].hex}/My Reverb (v2).soul`, fake('My Reverb (v2).soul'));
write(`patch-files/${P[6].hex}/Reverb Tail.soul`, fake('Reverb Tail.soul'));
write(`patch-files/${P[6].hex}/Reverb_Tail.soul`, fake('Reverb_Tail.soul (a different file)'));
write(`patch-files/${P[10].hex}/Main File.CPP`, fake('Main File.CPP'));
write(`patch-files/${dead.hex}/Old.hpp`, fake('Old.hpp of a deleted patch'));

const syx = tag => Buffer.concat([ Buffer.from([ 0xf0, 0x7d, 0x00, 0x10 ]), Buffer.from(tag, 'ascii'), Buffer.from([ 0xf7 ]) ]);
write('sysex/Gain.syx', syx('Gain'));
write('js/Gain.min.js', '/* synthetic web build of Gain */\n');
write('sysex/FaustTest.syx', syx('FaustTest'));
write('sysex/Pd_Drone.syx', syx('Pd_Drone'));
write('sysex/Heavy_Bells.syx', syx('Heavy_Bells'));
write('js/Heavy_Bells.min.js', '/* synthetic web build of Heavy Bells */\n');
write(`c/${P[4].hex}/Heavy_Bells.zip`, Buffer.from('PK\u0005\u0006' + '\u0000'.repeat(18), 'latin1'));
write('sysex/Deleted_Patch.syx', syx('Deleted_Patch'));

process.stdout.write(`wrote ${out}: ${patches.length} patches, ${users.length} users\n`);
