'use strict';

const CounterModel = require('../models/counter');

/**
 * Counts a use of a patch (`loads`: a build served; `stores`: the patch created or edited) for today.
 * Fire and forget: a counter that fails to count is logged and never fails the request.
 *
 * @param {Object} db
 * @param {string|Object} patchId
 * @param {'loads'|'stores'} kind
 */
const count = (db, patchId, kind) => {
  try {
    new CounterModel(db).increment(patchId, kind).catch(err => process.stderr.write(`could not count ${kind}: ${err}\n`));
  } catch (err) {
    process.stderr.write(`could not count ${kind}: ${err}\n`);
  }
};

module.exports = { count };
