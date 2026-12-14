'use strict';
// Sorts the compiler errors of a failed build by the box whose source they are in. The boxes' files share
// one directory with the generated host, so a diagnostic's file name says which box it belongs to.

// `/job/src/Clip.hpp:12:5: error: ...`: a diagnostic of gcc or clang.
const DIAGNOSTIC = /^(?:\S*\/)?([^\s/:]+):(\d+)(?::\d+)?: (fatal error|error|warning|note): /;
const NOISE = /^(?:make(?:\[\d+\])?: |\d+ errors? generated\.?$|compilation terminated\.?$|emcc: error: |shared:ERROR: )/;
const PATH_IN_TEXT = /(?:\/[^\s/:'"`]+)+\/(?=[^\s/:'"`]+:\d+)/g;

/**
 * The errors of a make log that are in a box's source files.
 *
 * @param {string} log - the output of the build
 * @param {Object} fileBoxes - file name to the id of the box it came from (`generate`'s `fileBoxes`)
 * @return {Object[]} `{ box, errors }` for each box with errors, in the order they appear; `errors` are the
 *   compiler's messages (an error with the lines the compiler prints under it), without directories.
 */
function boxErrors(log, fileBoxes) {
  const byBox = new Map();
  let current = null; // the error whose continuation lines are being collected
  for (const raw of String(log).split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = DIAGNOSTIC.exec(line);
    if (m) {
      const box = Object.prototype.hasOwnProperty.call(fileBoxes, m[1]) ? fileBoxes[m[1]] : null;
      const isError = m[3] === 'error' || m[3] === 'fatal error';
      if (box && (isError || (m[3] === 'note' && current && current.box === box))) {
        if (isError) {
          current = { box, lines: [] };
          if (!byBox.has(box)) byBox.set(box, []);
          byBox.get(box).push(current.lines);
        }
        current.lines.push(line.replace(PATH_IN_TEXT, ''));
      } else if (!(m[3] === 'note' && current)) {
        current = null;
      }
    } else if (current && !NOISE.test(line) && line.trim() !== '' && /^\s/.test(line)) {
      current.lines.push(line.replace(PATH_IN_TEXT, ''));
    } else {
      current = null;
    }
  }
  return [...byBox].map(([box, errors]) => ({ box, errors: [...new Set(errors.map((lines) => lines.join('\n')))] }));
}

/** Folds the errors of several builds (device, web) into one list, an error found by more than one only once. */
function mergeBoxErrors(lists) {
  const byBox = new Map();
  for (const list of lists) {
    for (const { box, errors } of list) {
      const seen = byBox.get(box) || [];
      for (const e of errors) if (!seen.includes(e)) seen.push(e);
      byBox.set(box, seen);
    }
  }
  return [...byBox].map(([box, errors]) => ({ box, errors }));
}

/** The text of the errors of a box, as it is shown. */
function formatBoxErrors(list) {
  return list.map(({ box, errors }) => `box "${box}" does not compile:\n${errors.join('\n')}`).join('\n');
}

module.exports = { boxErrors, mergeBoxErrors, formatBoxErrors };
