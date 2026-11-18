'use strict';

const errorResponse = require('./error-response');

const ID_PATTERN = /^[a-f\d]{24}$/i;

/** A patch id is a 24-character hex string (a MongoDB ObjectId). */
const isValidPatchId = id => typeof id === 'string' && ID_PATTERN.test(id);

/**
 * Express middleware: answers `400 "Invalid patch ID."` unless `req.params.id` is a patch id.
 * Used on every route that takes a patch id, so a malformed id never reaches the database driver.
 */
const requireValidPatchId = (req, res, next) => {
  if (!isValidPatchId(req.params.id)) {
    return errorResponse({ public: true, status: 400, message: 'Invalid patch ID.' }, res);
  }
  next();
};

module.exports = { isValidPatchId, requireValidPatchId };
