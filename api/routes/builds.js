'use strict';

const router = require('express').Router();

const PatchModel = require('../models/patch');
const BuildModel = require('../models/build');
const { requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');
const { download: downloadBuild, build, PLATFORMS, DEFAULT_PLATFORM } = require('../lib/patch-build');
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
 * The platform of a build request: OWL2 unless OWL3 is asked for.
 *
 * @param {*} platform
 * @return {string}
 */
const getPlatform = (platform = DEFAULT_PLATFORM) => {
  const normalized = String(platform).toUpperCase();
  if (!PLATFORMS.includes(normalized)) {
    throw { public: true, message: 'Invalid platform.', status: 400 };
  }
  return normalized;
};

/**
 * Downloads the build for the specified patch.
 *
 * GET /builds/{patchId}[?format={sysex|js|c}][&platform={OWL2|OWL3}]
 *
 * The `format` parameter defaults to `sysex`, `platform` (sysex only) to `OWL2`.
 */
router.get('/:id', requireValidPatchId, function (req, res) {

  const id = req.params.id;
  const query = req.query;
  let format;
  let platform;
  let stream = false;
  const patchModel = new PatchModel(req.db);

  // Determine whether the patch will be downloaded or streamed in-line
  if (query.download && (query.download == 0 || query.download == 'false' || query.download == '')) {
    stream = true;
  }

  // Determine patch format
  try {
    format = getBuildFormat(query.format);
    platform = getPlatform(query.platform);
  } catch (error) {
    return errorResponse(error, res);
  }

  patchModel.getById(id)
    .then(patch => {
      if (!patch) {
        throw { status: 404, public: true, message: 'Patch not found.' };
      }
      return downloadBuild(patch, patchModel, stream, format, res, platform);
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Builds the specified patch with the compiler service (lib/patch-build.js) and stores the builds.
 *
 * PUT /builds/{patchId}   body: { format?: 'sysex'|'js'|'c', platform?: 'OWL2'|'OWL3' }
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

  let platform;
  try {
    platform = getPlatform(req.body.platform);
  } catch (error) {
    return errorResponse(error, res);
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

      return build(patch, format, { platform, builds: new BuildModel(req.db) }).then(response => {
        process.stdout.write(`Compiling ${id} (${platform}): ${response.success ? 'success' : 'failure'}\n`);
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
