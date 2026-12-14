// The composition descriptor validator exists three times, because the API image and the SPA build each see only
// their own directory: composition/src/validate.js (the compiler's), api/lib/composition-descriptor.js and
// spa/src/lib/compositionDescriptor.js. This runs the same descriptors through all three and fails when they disagree.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as spa from '../../spa/src/lib/compositionDescriptor.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const compiler = require('../../composition/src/validate');
const api = require('../lib/composition-descriptor');

const examples = path.join(here, '../../composition/test/examples');
const load = name => JSON.parse(fs.readFileSync(path.join(examples, name), 'utf8'));
const fromExamples = fs.readdirSync(examples).filter(n => n.endsWith('.json')).map(n => [ n, load(n) ]);

const change = fn => {
  const d = load('valid-stereo.json');
  fn(d);
  return d;
};
const cases = [
  ...fromExamples,
  [ 'null', null ],
  [ 'an array', [] ],
  [ 'a duplicate box id', change(d => { d.chain[1].id = 'comp'; }) ],
  [ 'an unknown field', change(d => { d.chain[0].extra = 1; }) ],
  [ 'an empty chain', change(d => { d.chain = []; }) ],
  [ 'a control assigned twice', change(d => { d.assignments.push({ control: 'A', targets: d.assignments[0].targets }); }) ],
  [ 'no assignments', change(d => { delete d.assignments; }) ],
  [ 'a bad version', change(d => { d.version = 2; }) ],
];

describe('the three composition descriptor validators', () => {
  it.each(cases)('agree on %s', (name, descriptor) => {
    const expected = compiler.validate(descriptor);
    expect(api.validate(descriptor)).toEqual(expected);
    expect(spa.validate(descriptor)).toEqual(expected);
  });

  it('agree on the languages', () => {
    expect(api.LANGUAGES).toEqual(compiler.LANGUAGES);
    expect(spa.LANGUAGES).toEqual(compiler.LANGUAGES);
  });

  it('see both valid and invalid cases', () => {
    expect(cases.some(([ , d ]) => compiler.validate(d).length === 0)).toBe(true);
    expect(cases.some(([ , d ]) => compiler.validate(d).length > 0)).toBe(true);
  });
});
