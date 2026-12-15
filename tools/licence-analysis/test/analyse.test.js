'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { analyse, decide, toCsv, classify } = require('../analyse');

const ID = '5a1b2c3d4e5f607182930001';
const tmp = () => fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'licence-analysis-'));

const withFiles = (files, fn) => {
  const root = tmp();
  try {
    Object.keys(files).forEach(rel => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), files[rel]);
    });
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

const patch = (extra = {}) => Object.assign({ _id: ID, name: 'Gain', description: 'A gain.', github: [] }, extra);
const url = name => `https://www.rebeltech.org/api/patch/${ID}/files/${name}`;

test('no evidence is unknown, not GPL', () => {
  const [ r ] = analyse([ patch() ]);
  assert.strictEqual(r.proposedLicence, 'unknown');
  assert.strictEqual(r.confidence, 'none');
  assert.strictEqual(r.conflict, false);
  assert.deepStrictEqual(r.evidence, []);
});

test('an SPDX tag in a source file: high confidence, with file and line', () => withFiles({
  [`${ID}/Gain.hpp`]: '// header\n// SPDX-License-Identifier: MIT\n',
}, files => {
  const [ r ] = analyse([ patch({ github: [ url('Gain.hpp') ] }) ], { files });
  assert.strictEqual(r.proposedLicence, 'MIT');
  assert.strictEqual(r.confidence, 'high');
  assert.strictEqual(r.evidence[0].file, 'Gain.hpp');
  assert.strictEqual(r.evidence[0].line, 2);
  assert.strictEqual(r.evidence[0].source, 'spdx');
}));

test('one licence for each family, from header text in a source', () => {
  const cases = {
    'GPL-3.0-or-later': '/* GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. */',
    'LGPL-2.1-only': '// GNU Lesser General Public License, version 2.1',
    MIT: '// Permission is hereby granted, free of charge, to any person obtaining a copy of this software',
    'BSD-2-Clause': '// Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: 1. Redistributions of source code. 2. Redistributions in binary form.',
    'Apache-2.0': '// Licensed under the Apache License, Version 2.0',
    'CC-BY-SA-4.0': '// CC BY-SA 4.0',
    'CC0-1.0': '// CC0',
  };
  Object.keys(cases).forEach(expected => withFiles({ [`${ID}/a.cpp`]: `${cases[expected]}\n` }, files => {
    const [ r ] = analyse([ patch({ github: [ url('a.cpp') ] }) ], { files });
    assert.strictEqual(r.proposedLicence, expected);
  }));
});

test('two licences in the sources are a conflict: unknown, low, candidates listed', () => withFiles({
  [`${ID}/a.cpp`]: '// SPDX-License-Identifier: GPL-3.0-or-later\n',
  [`${ID}/b.h`]: '// SPDX-License-Identifier: MIT\n',
}, files => {
  const [ r ] = analyse([ patch({ github: [ url('a.cpp'), url('b.h') ] }) ], { files });
  assert.strictEqual(r.proposedLicence, 'unknown');
  assert.strictEqual(r.confidence, 'low');
  assert.strictEqual(r.conflict, true);
  assert.deepStrictEqual(r.candidates.sort(), [ 'GPL-3.0-or-later', 'MIT' ]);
  assert.strictEqual(r.evidence.length, 2);
}));

test('a description that disagrees with the source is a conflict', () => withFiles({
  [`${ID}/a.cpp`]: '// SPDX-License-Identifier: MIT\n',
}, files => {
  const [ r ] = analyse([ patch({ description: 'Licensed under CC BY-SA 4.0', github: [ url('a.cpp') ] }) ], { files });
  assert.strictEqual(r.conflict, true);
  assert.strictEqual(r.proposedLicence, 'unknown');
}));

test('description only: medium with a licence word, low for a bare name', () => {
  const [ a, b ] = analyse([
    patch({ description: 'Released under the MIT licence.' }),
    patch({ _id: 'b'.repeat(24), description: 'Sounds like a GPL3 synth.' }),
  ]);
  assert.strictEqual(a.proposedLicence, 'MIT');
  assert.strictEqual(a.confidence, 'medium');
  assert.strictEqual(a.evidence[0].source, 'description');
  assert.strictEqual(b.proposedLicence, 'GPL-3.0-only');
  assert.strictEqual(b.confidence, 'low');
});

test('GitHub metadata, pre-fetched: medium; NOASSERTION is ignored', () => {
  const github = [ 'https://github.com/Some/Repo/blob/main/x.cpp' ];
  const meta = { 'some/repo': { license: { spdx_id: 'Apache-2.0' } } };
  const [ r ] = analyse([ patch({ github }) ], { githubMeta: meta });
  assert.strictEqual(r.proposedLicence, 'Apache-2.0');
  assert.strictEqual(r.confidence, 'medium');
  assert.strictEqual(r.evidence[0].source, 'github');
  const [ n ] = analyse([ patch({ github }) ], { githubMeta: { 'some/repo': { license: { spdx_id: 'NOASSERTION' } } } });
  assert.strictEqual(n.proposedLicence, 'unknown');
});

test('old wp-content URLs, odd names, missing, binary and unsafe files', () => withFiles({
  [`${ID}/My_Reverb__v2_.soul`]: '// SPDX-License-Identifier: ISC\n',
  [`${ID}/bin.dat`]: Buffer.from([ 0, 1, 2 ]),
}, files => {
  const [ r ] = analyse([ patch({ github: [
    `https://www.rebeltech.org/wp-content/uploads/patch-files/tmp-0a1b2c3d4e/My%20Reverb%20(v2).soul`,
    url('gone.cpp'), url('bin.dat'), url('..%2F..%2Fetc%2Fpasswd'),
  ] }) ], { files });
  assert.strictEqual(r.proposedLicence, 'ISC');
  assert.strictEqual(r.notes.length, 3);
}));

test('classify', () => {
  assert.deepStrictEqual(classify('https://github.com/o/r.git'), { repo: 'o/r' });
  assert.deepStrictEqual(classify('/api/patch/abc/files/x%20y.cpp'), { dir: 'abc', name: 'x y.cpp' });
  assert.strictEqual(classify('https://example.com/x'), null);
});

test('decide, and the CSV quotes what needs it', () => {
  assert.strictEqual(decide([]).licence, 'unknown');
  const [ r ] = analyse([ patch({ name: 'A "quoted", name', description: 'MIT license' }) ]);
  const csv = toCsv([ r ]);
  assert.match(csv, /^patch_id,name,proposed_licence,confidence,conflict,candidates,evidence,notes\n/);
  assert.match(csv, /"A ""quoted"", name",MIT,medium,no,MIT,\[description\] MIT description:1: MIT license,/);
});

test('the command line reads an API response and a mongoexport file, writes a report, nothing else', () => {
  const root = tmp();
  try {
    fs.writeFileSync(path.join(root, 'api.json'), JSON.stringify({ success: true, result: patch({ description: 'GPLv3 license' }) }));
    fs.writeFileSync(path.join(root, 'export.json'), `${JSON.stringify({ _id: { $oid: 'c'.repeat(24) }, name: 'Two', description: 'none', github: [] })}\n`);
    const out = path.join(root, 'out', 'report.csv');
    const run = spawnSync(process.execPath, [ path.join(__dirname, '..', 'analyse.js'), '--input', root, '--out', out ], { encoding: 'utf8' });
    assert.strictEqual(run.status, 0, run.stderr);
    assert.match(run.stdout, /patches=2 /);
    const lines = fs.readFileSync(out, 'utf8').trim().split('\n');
    assert.strictEqual(lines.length, 3);
    assert.ok(lines.some(l => l.includes('GPL-3.0-only')));
    assert.ok(lines.some(l => l.includes(',unknown,none,')));
    const bad = spawnSync(process.execPath, [ path.join(__dirname, '..', 'analyse.js') ], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
