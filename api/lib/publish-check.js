'use strict';

/**
 * Publish validation (DEL10): what a patch needs before it can go from private to published.
 *
 * The SPA has the same function in `spa/src/lib/publishCheck.js` (it cannot import from here). The two are kept in
 * sync by `api/test/publish-check-sync.test.js`, which runs the same cases through both and compares the answers.
 * Change one and the test fails until you change the other.
 *
 * Not a check: a badge for a device-confirmed run (DEL11). It never blocks publishing.
 */

// What a new patch gets when it names no parameters (`Patch#sanitize`). A patch whose parameters are only these
// has not named anything.
const DEFAULT_PARAMETERS = [
  { id: 0, name: 'A', io: 'input', type: 'float' },
  { id: 1, name: 'B', io: 'input', type: 'float' },
  { id: 2, name: 'C', io: 'input', type: 'float' },
  { id: 3, name: 'D', io: 'input', type: 'float' },
  { id: 4, name: 'Exp', io: 'input', type: 'float' },
  { id: 80, name: 'Pushbutton', io: 'input', type: 'bool' },
];

const CHECKS = [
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

/**
 * Runs every check.
 *
 * @param {Object} patch - `description`, `instructions`, `parameters`
 * @param {{hasSysex: boolean}} context - whether a SysEx build exists, on any platform
 * @return {Array<{id: string, label: string, ok: boolean}>} one entry per check, in a fixed order
 */
const publishChecks = (patch, { hasSysex } = {}) => {
  const p = patch || {};
  const ok = {
    description: hasText(p.description),
    instructions: hasText(p.instructions),
    parameters: hasNamedParameter(p.parameters),
    sysex: !!hasSysex,
  };
  return CHECKS.map(check => ({ id: check.id, label: check.label, ok: ok[check.id] }));
};

/**
 * The checks that fail, all of them at once.
 */
const failedChecks = (patch, context) => publishChecks(patch, context).filter(check => !check.ok);

/**
 * Whether a request body asks for a published patch, read the way `published` is sanitized
 * (`'0'` and false are private, any other value is published; absent means private).
 */
const wantsPublished = value => value !== undefined && !(value == '0'); // eslint-disable-line eqeqeq

/**
 * The error to answer with when a patch may not be published, or null. Lists every failing check at once:
 * `422 { type: 'publish_checks', failures: [{ id, label }], message }`.
 */
const refusal = (patch, context) => {
  const failures = failedChecks(patch, context).map(({ id, label }) => ({ id, label }));
  if (!failures.length) {
    return null;
  }
  return {
    message: 'This patch cannot be published yet. It needs: ' + failures.map(f => f.label).join('; ') + '.',
    status: 422,
    type: 'publish_checks',
    failures,
    public: true,
  };
};

module.exports = { DEFAULT_PARAMETERS, CHECKS, publishChecks, failedChecks, wantsPublished, refusal };
