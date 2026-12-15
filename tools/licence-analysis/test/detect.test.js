'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { scan } = require('../detect');

const ids = (text, kind = 'source') => scan(text, kind).map(e => e.licence);

test('SPDX identifiers, with deprecated forms normalised and expressions kept', () => {
  assert.deepStrictEqual(ids('// SPDX-License-Identifier: MIT\nint x;'), [ 'MIT' ]);
  assert.deepStrictEqual(ids('/* SPDX-License-Identifier: GPL-3.0+ */'), [ 'GPL-3.0-or-later' ]);
  assert.deepStrictEqual(ids('# SPDX-License-Identifier: GPL-2.0'), [ 'GPL-2.0-only' ]);
  assert.deepStrictEqual(ids('// SPDX-License-Identifier: (MIT OR Apache-2.0)'), [ 'MIT OR Apache-2.0' ]);
  const e = scan('\n\n// SPDX-License-Identifier: MIT', 'source')[0];
  assert.strictEqual(e.source, 'spdx');
  assert.strictEqual(e.line, 3);
});

test('GPL family headers', () => {
  const gpl2 = `/*
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 */`;
  const e = scan(gpl2, 'source');
  assert.deepStrictEqual(e.map(x => x.licence), [ 'GPL-2.0-or-later' ]);
  assert.strictEqual(e[0].source, 'header');
  assert.strictEqual(e[0].line, 3);
  assert.deepStrictEqual(ids('// under the terms of the GNU General Public License, version 3.'), [ 'GPL-3.0-only' ]);
  assert.deepStrictEqual(ids('// GNU Lesser General Public License version 2.1 or (at your option) any later version'), [ 'LGPL-2.1-or-later' ]);
  assert.deepStrictEqual(ids('// GNU Affero General Public License version 3'), [ 'AGPL-3.0-only' ]);
  assert.deepStrictEqual(ids('Released under GPLv3'), [ 'GPL-3.0-only' ]);
  assert.deepStrictEqual(ids('GPL-2.0+'), [ 'GPL-2.0-or-later' ]);
  assert.deepStrictEqual(ids('LGPL 2.1'), [ 'LGPL-2.1-only' ]);
});

test('an unversioned GPL is not guessed', () => {
  assert.deepStrictEqual(ids('This is GPL code.'), [ 'LicenseRef-GPL-unspecified' ]);
  assert.deepStrictEqual(ids('the GNU General Public License'), [ 'LicenseRef-GPL-unspecified' ]);
});

test('MIT, ISC, zlib and the unlicense', () => {
  const mit = '// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files';
  assert.deepStrictEqual(ids(mit), [ 'MIT' ]);
  assert.deepStrictEqual(ids('Licensed under the MIT license'), [ 'MIT' ]);
  assert.deepStrictEqual(ids('The MIT License (MIT)'), [ 'MIT' ]);
  assert.deepStrictEqual(ids('Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted'), [ 'ISC' ]);
  assert.deepStrictEqual(ids('This is free and unencumbered software released into the public domain.'), [ 'Unlicense' ]);
  assert.deepStrictEqual(ids('Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely'), [ 'Zlib' ]);
});

test('BSD clauses', () => {
  const head = 'Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:';
  const two = `${head}\n1. Redistributions of source code must retain the above copyright notice.\n2. Redistributions in binary form must reproduce the above copyright notice.`;
  assert.deepStrictEqual(ids(two), [ 'BSD-2-Clause' ]);
  assert.deepStrictEqual(ids(`${two}\n3. Neither the name of the author nor the names of contributors may be used to endorse or promote products.`), [ 'BSD-3-Clause' ]);
  assert.deepStrictEqual(ids(`${two}\n3. All advertising materials mentioning features must display this.`), [ 'BSD-4-Clause' ]);
  assert.deepStrictEqual(ids('BSD 3-Clause license'), [ 'BSD-3-Clause' ]);
  assert.deepStrictEqual(ids('a BSD license'), [ 'LicenseRef-BSD-unspecified' ]);
});

test('Apache and MPL', () => {
  assert.deepStrictEqual(ids('Licensed under the Apache License, Version 2.0 (the "License");'), [ 'Apache-2.0' ]);
  assert.deepStrictEqual(ids('Apache 2.0'), [ 'Apache-2.0' ]);
  assert.deepStrictEqual(ids('Apache license'), [ 'LicenseRef-Apache-unspecified' ]);
  assert.deepStrictEqual(ids('Mozilla Public License, v. 2.0'), [ 'MPL-2.0' ]);
});

test('Creative Commons variants', () => {
  assert.deepStrictEqual(ids('CC0'), [ 'CC0-1.0' ]);
  assert.deepStrictEqual(ids('CC BY 4.0', 'description'), [ 'CC-BY-4.0' ]);
  assert.deepStrictEqual(ids('CC BY-SA 4.0', 'description'), [ 'CC-BY-SA-4.0' ]);
  assert.deepStrictEqual(ids('CC-BY-NC-ND-3.0', 'description'), [ 'CC-BY-NC-ND-3.0' ]);
  assert.deepStrictEqual(ids('Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International', 'description'), [ 'CC-BY-NC-SA-4.0' ]);
  assert.deepStrictEqual(ids('Creative Commons Attribution 3.0', 'description'), [ 'CC-BY-3.0' ]);
  assert.deepStrictEqual(ids('CC BY-SA', 'description'), [ 'LicenseRef-CC-BY-SA-unspecified' ]);
});

test('descriptions: a licence word nearby makes the mention a statement', () => {
  const [ a ] = scan('Released under the MIT licence. Enjoy!', 'description');
  assert.strictEqual(a.licence, 'MIT');
  assert.strictEqual(a.source, 'description');
  assert.strictEqual(a.context, true);
  const [ b ] = scan('A distortion; the gain stage is like a GPL synth.', 'description');
  assert.strictEqual(b.context, false);
});

test('no evidence, and words that are not licences', () => {
  assert.deepStrictEqual(ids('A simple gain patch.\nint main() { return 0; }'), []);
  assert.deepStrictEqual(ids('MIT researchers and a gpl file, the bsd of it, free software'), []);
  assert.deepStrictEqual(ids(''), []);
  assert.deepStrictEqual(ids(undefined), []);
});
