'use strict';
// Small synthetic seed, used when test/fixtures/api/ has no snapshot yet. The documents
// have the shape the API stores (api/lib/patch.js, api/lib/patch-field-validators.js):
// name, seoName, compilationType, author ({name} or {wordpressId}), description,
// instructions, parameters, inputs, outputs, soundcloud, github (source file URLs), cycles,
// bytes, tags, creationTimeUtc (ms), published, downloadCount, starList ([{userId, timeStamp}]).
//
// Ids are fixed so that seeding is repeatable. Authors with a wordpressId stand for
// WordPress users; the API looks their display names up in WordPress, which the local
// stack does not have, so only the list request is expected to work for them.

const types = ['cpp', 'faust', 'pd', 'heavy', 'gen', 'soul', 'maximilian'];

const DAY = 24 * 3600 * 1000;
const BASE = Date.UTC(2023, 0, 1);

// Same rule as Patch.generateSeoName() in api/lib/patch.js.
const seoNameOf = name => name.replace(/[^a-z0-9]+/gi, '_');

const params = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 2, name: 'C', io: 'input', type: 'float' },
  { id: 3, name: 'D', io: 'input', type: 'float' },
  { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' },
];

const hex = n => ('000000000000000000000000' + n.toString(16)).slice(-24);
const gh = (file, repo = 'pingdynasty/OwlPatches') =>
  `https://github.com/${repo}/blob/master/${file}`;
const wp = (dir, file) =>
  `https://www.rebeltech.org/wp-content/uploads/patch-files/${dir}/${file}`;
const ext = { cpp: 'hpp', faust: 'dsp', pd: 'pd', heavy: 'pd', gen: 'cpp', soul: 'soul', maximilian: 'cpp' };

function make(i, over) {
  const name = over.name;
  return Object.assign({
    _id: hex(0x5e0000 + i),
    name,
    seoName: seoNameOf(name),
    compilationType: 'cpp',
    author: { name: 'Synthetic Author ' + (i % 3) },
    description: `Seed patch ${i}: ${name}.`,
    instructions: 'Turn the knobs.',
    parameters: params,
    inputs: 2,
    outputs: 2,
    soundcloud: [],
    github: [gh(`${seoNameOf(name)}.hpp`)],
    cycles: 1000 * (i + 1),
    bytes: 2048 * (i + 1),
    tags: ['seed', 'test'],
    creationTimeUtc: BASE + i * DAY,
    published: true,
    downloadCount: i * 10,
    starList: [],
  }, over);
}

const patches = [];

// One patch per compilation type.
types.forEach((t, i) => {
  patches.push(make(i, {
    name: `Seed ${t} patch`,
    compilationType: t,
    github: [gh(`Seed_${t}.${ext[t]}`)],
    tags: ['seed', t],
    starList: i % 3 === 0 ? [] : [{ userId: 1 + i, timeStamp: BASE + i * DAY + 1000 }],
  }));
});

// A multi-file patch: a patch file, a header and a data file from the site's upload directory.
patches.push(make(7, {
  name: 'Seed multi file patch',
  github: [
    wp('tmp55f9a1bd53df71.81542285', 'MultiPatch.hpp'),
    wp('tmp55f9a1bd53df71.81542285', 'Helper.h'),
    wp('tmp55f9a1bd53df71.81542285', 'table.dat'),
  ],
  tags: ['seed', 'multi-file'],
  soundcloud: ['https://soundcloud.com/hoxtonowl/seed-demo'],
  author: { wordpressId: 7 },
  starList: [1, 2, 3, 4].map(u => ({ userId: u, timeStamp: BASE + 7 * DAY + u * 1000 })),
}));

// A patch whose name has spaces, quotes, a dot and non-ASCII characters.
patches.push(make(8, {
  name: 'Dr. Strange\'s "Über" Delay – ✓',
  tags: ['seed', 'odd name'],
  author: { wordpressId: 8 },
  starList: [{ userId: 2, timeStamp: BASE + 8 * DAY + 2000 }],
}));

// An unpublished patch: the anonymous GET /patches list excludes it (private-patch policy); it shows in the list
// only for its own author. A direct fetch by id or seoName still returns it to anyone.
patches.push(make(9, {
  name: 'Seed unpublished draft',
  published: false,
  tags: [],
  downloadCount: 0,
}));

module.exports = { patches, seoNameOf };
