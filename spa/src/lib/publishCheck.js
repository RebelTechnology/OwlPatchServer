// Publish validation (DEL10): what a patch needs before it can go from private to published.
//
// The API has the same function in `api/lib/publish-check.js`. `api/test/publish-check-sync.test.js` runs the same
// cases through both and compares the answers: change one and the test fails until you change the other.
//
// Not a check: the badge for a device-confirmed run (DEL11). It never blocks publishing.

// What a new patch gets when it names no parameters. A patch whose parameters are only these has named nothing.
export const DEFAULT_PARAMETERS = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 2, name: 'C', io: 'input', type: 'float' },
  { id: 3, name: 'D', io: 'input', type: 'float' },
  { id: 4, name: 'Exp', io: 'input', type: 'float' },
  { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' },
];

export const CHECKS = [
  { id: 'description', label: 'A description' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'parameters', label: 'Named parameters (not the defaults A, B, C, D, Exp and Pushbutton)' },
  { id: 'sysex', label: 'At least one SysEx build (compile the patch)' },
];

const hasText = value => typeof value === 'string' && value.trim().length > 0;

const hasNamedParameter = parameters => Array.isArray(parameters) && parameters.some(p => {
  if (!p || typeof p !== 'object' || !hasText(p.name)) {
    return false;
  }
  const name = p.name.trim();
  return !DEFAULT_PARAMETERS.some(d => d.id === p.id && d.name === name);
});

// Whether the API said the patch has a SysEx build on any platform (`sysExAvailable` is OWL2, `builds` has one
// entry per platform with a build).
export const hasSysexBuild = patch => !!patch && (!!patch.sysExAvailable || (!!patch.builds && Object.keys(patch.builds).length > 0));

// Runs every check. `patch` has `description`, `instructions` and `parameters`; `hasSysex` says whether a SysEx
// build exists on any platform. Returns one `{ id, label, ok }` per check, in a fixed order.
export const publishChecks = (patch, { hasSysex } = {}) => {
  const p = patch || {};
  const ok = {
    description: hasText(p.description),
    instructions: hasText(p.instructions),
    parameters: hasNamedParameter(p.parameters),
    sysex: !!hasSysex,
  };
  return CHECKS.map(check => ({ id: check.id, label: check.label, ok: ok[check.id] }));
};

export const failedChecks = (patch, context) => publishChecks(patch, context).filter(check => !check.ok);
