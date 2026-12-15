// The API and the SPA each have the publish check (api/lib/publish-check.js, spa/src/lib/publishCheck.js): the SPA
// cannot import from the API. This runs the same cases through both and fails when they disagree.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as spa from '../../spa/src/lib/publishCheck.js';

const require = createRequire(import.meta.url);
const api = require('../lib/publish-check');
const { DEFAULT_LICENCE } = require('../lib/licence');
const Patch = require('../lib/patch');

const named = [ { id: 7, name: 'Cutoff', io: 'input', type: 'float' } ];
const defaults = api.DEFAULT_PARAMETERS;
const full = { description: 'd', instructions: 'i', parameters: named };

const cases = [
  [ full, true ], [ full, false ], [ {}, false ], [ {}, true ], [ null, true ], [ undefined, undefined ],
  [ { ...full, description: ' ' }, true ], [ { ...full, description: 3 }, true ],
  [ { ...full, instructions: undefined }, true ],
  [ { ...full, parameters: [] }, true ], [ { ...full, parameters: 'x' }, true ], [ { ...full, parameters: [ null ] }, true ],
  [ { ...full, parameters: defaults }, true ], [ { ...full, parameters: defaults.slice(0, 2) }, true ],
  [ { ...full, parameters: [ { id: 0, name: ' A ' } ] }, true ], [ { ...full, parameters: [ { id: 9, name: 'A' } ] }, true ],
  [ { ...full, parameters: [ { id: 0, name: '' } ] }, true ], [ { ...full, parameters: [ ...defaults, ...named ] }, true ],
];

describe('API and SPA publish checks', () => {
  it.each(cases.map((c, i) => [ i, ...c ]))('agree on case %i', (i, patch, hasSysex) => {
    expect(spa.publishChecks(patch, { hasSysex })).toEqual(api.publishChecks(patch, { hasSysex }));
    expect(spa.failedChecks(patch, { hasSysex })).toEqual(api.failedChecks(patch, { hasSysex }));
  });

  it('have the same checks and default parameters', () => {
    expect(spa.CHECKS).toEqual(api.CHECKS);
    expect(spa.DEFAULT_PARAMETERS).toEqual(api.DEFAULT_PARAMETERS);
  });

  it('a new patch without parameters gets the defaults the check recognises', () => {
    const patch = new Patch();
    patch.sanitize();
    expect(patch.parameters).toEqual(api.DEFAULT_PARAMETERS);
    expect(api.publishChecks(patch, { hasSysex: true }).find(c => c.id === 'parameters').ok).toBe(false);
  });

  it('the default licence is one the SPA offers', async () => {
    const { LICENCES } = await import('../../spa/src/lib/licences.js');
    expect(LICENCES.map(l => l.value)).toContain(DEFAULT_LICENCE);
    expect(spa.hasSysexBuild({ builds: { OWL3: {} } })).toBe(true);
  });
});
