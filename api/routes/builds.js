'use strict';

const router = require('express').Router();

const PatchModel = require('../models/patch');
const { requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');
const { download: downloadBuild, build, compilationTypeOf, hasDeviceBuild } = require('../lib/patch-build');
const errorResponse = require('../lib/error-response');

/**
 * Convenience function for validating and normalizing the build format.
 *
 * @param {string} format
 * @return {string}
 */
const getBuildFormat = (buildFormat='sysex') => {

  if (buildFormat === 'syx') { // 'syx' is just an alias for 'sysex'
    buildFormat = 'sysex'; // normalize
  }

  // validate
  if (buildFormat !== 'js' && buildFormat !== 'sysex' && buildFormat !== 'c') {
    throw { public: true, message: 'Invalid format.', status: 500 };
  }

  return buildFormat;
};

/**
 * Downloads the build for the specified patch.
 *
 * GET /builds/{patchId}[?format={sysex|js}]
 *
 * The `format` parameter defaults to `sysex`.
 */
router.get('/:id', requireValidPatchId, function (req, res) {

  const id = req.params.id;
  const query = req.query;
  let format;
  let stream = false;
  const patchModel = new PatchModel(req.db);

  // Determine whether the patch will be downloaded or streamed in-line
  if (query.download && (query.download == 0 || query.download == 'false' || query.download == '')) {
    stream = true;
  }

  // Determine patch format
  try {
    format = getBuildFormat(query.format);
  } catch (error) {
    return errorResponse(error, res);
  }

  patchModel.getById(id)
    .then(patch => {
      if (!patch) {
        throw { status: 404, public: true, message: 'Patch not found.' };
      }
      return downloadBuild(patch, patchModel, stream, format, res);
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Builds the specified patch with the compiler service (lib/patch-build.js) and stores the builds.
 *
 * PUT /builds/{patchId}
 */
router.put('/:id', requireValidPatchId, requireUser('Access denied.'), (req, res) => {

  const user = res.locals.userInfo;
  const id = req.params.id;

  // Build format
  let format = 'sysex'; // default
  if (req.body.format) {
    try {
      format = getBuildFormat(req.body.format);
    } catch (error) {
      return errorResponse(error, res);
    }
  }

  const patchModel = new PatchModel(req.db);
  patchModel.getById(id)
    .then(patch => {

      if (!patch) {
        throw { message: 'Patch not found.', status: 404, public: true };
      }

      // Check if user can compile patch
      if (!user.isAdmin && (!patch.author || !patch.author.wordpressId || patch.author.wordpressId !== user.wpUserId)) {
        throw { status: 401, public: true, message: 'You are not authorized to compile this patch.' };
      }

      // A stored type wins over the main file, so the type is known before the sources are read.
      const compilationType = compilationTypeOf(patch, '');
      if (!hasDeviceBuild(compilationType)) {
        throw { status: 501, public: true, message: `A ${compilationType} patch has no device build yet.` };
      }

      return build(patch, format).then(response => {
        process.stdout.write(`Compiling ${id}: ${response.success ? 'success' : 'failure'}\n`);
        res.status(200).json(response);
      });
    })
    .catch(error => {
      if (error && error.status === 503 && error.retryAfter) {
        res.setHeader('Retry-After', String(error.retryAfter));
      }
      return errorResponse(error, res);
    });
});


module.exports = router;
