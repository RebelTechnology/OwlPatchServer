'use strict';

const errorResponse = require('./error-response');

const ID_PATTERN = /^[a-f\d]{24}$/i;

/** A patch id is a 24-character hex string (a MongoDB ObjectId), in either case. */
const isValidPatchId = id => typeof id === 'string' && ID_PATTERN.test(id);

/**
 * The canonical form of a patch id: lower case, as MongoDB prints an ObjectId and as the patch's upload directory
 * is named. The database finds a patch by an id in either case, the file system does not, so every route works
 * with this form only (review F1: an upper-case id must not make a second upload directory).
 */
const canonicalPatchId = id => id.toLowerCase();

/**
 * Express middleware: answers `400 "Invalid patch ID."` unless `req.params.id` is a patch id, and replaces it with
 * its canonical (lower-case) form. Used on every route that takes a patch id, so a malformed id never reaches the
 * database driver and an id never names a directory in another case.
 */
const requireValidPatchId = (req, res, next) => {
  if (!isValidPatchId(req.params.id)) {
    return errorResponse({ public: true, status: 400, message: 'Invalid patch ID.' }, res);
  }
  req.params.id = canonicalPatchId(req.params.id);
  next();
};

module.exports = { isValidPatchId, canonicalPatchId, requireValidPatchId };
