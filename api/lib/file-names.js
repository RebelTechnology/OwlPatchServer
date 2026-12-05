'use strict';

/**
 * The name of a patch's source file, as stored by this API (docs/api.md, "File names"):
 *
 *   one to MAX_DEPTH segments joined by `/` (`Main.pd`, `lib/voice.pd`, `lib/osc/saw.pd`), each segment
 *   `[A-Za-z0-9_-][A-Za-z0-9._-]*` (so never empty, never `.` or `..`, no dot-file, no `\`, no NUL), and at most
 *   MAX_NAME_LENGTH characters in all.
 *
 * A `/` means nested directories below the patch's directory. No dependencies: also used by the field validators.
 */

const SEGMENT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const MAX_DEPTH = 3;
const MAX_NAME_LENGTH = 200;

const isValidSegment = segment => typeof segment === 'string' && SEGMENT_PATTERN.test(segment) && segment !== '.' && segment !== '..';

/** Whether `name` is a valid file name: see above. */
const isValidName = name => {
  if (typeof name !== 'string' || name.length < 1 || name.length > MAX_NAME_LENGTH) {
    return false;
  }
  const segments = name.split('/');
  return segments.length <= MAX_DEPTH && segments.every(isValidSegment);
};

/**
 * The file name of a route's `*name` parameter (Express 5 gives the decoded segments as an array), or null when it
 * is not a valid name. A segment is checked on its own, after decoding, so an encoded `/` (`%2F`), `\`, NUL or `..`
 * (`%2e%2e`) inside a segment never makes it a valid name.
 *
 * @param {Array<string>|string} segments
 * @return {?string}
 */
const fromSegments = segments => {
  const list = Array.isArray(segments) ? segments : [ segments ];
  if (!list.length || list.length > MAX_DEPTH || !list.every(isValidSegment)) {
    return null;
  }
  const name = list.join('/');
  return isValidName(name) ? name : null;
};

/**
 * Whether two names are different names of one file or folder on a case-insensitive volume: equal but for case
 * in their first differing segment (`Lib/a.pd` and `lib/b.pd`, `main.pd` and `Main.pd`).
 */
const differOnlyInCase = (a, b) => {
  const x = a.split('/');
  const y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) {
      return x[i].toLowerCase() === y[i].toLowerCase();
    }
  }
  return false;
};

module.exports = {
  SEGMENT_PATTERN,
  MAX_DEPTH,
  MAX_NAME_LENGTH,
  isValidSegment,
  isValidName,
  fromSegments,
  differOnlyInCase,
};
