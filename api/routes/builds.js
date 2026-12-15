'use strict';

const router = require('express').Router();

const PatchModel = require('../models/patch');
const BuildModel = require('../models/build');
const { requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');
const { download: downloadBuild, build, compilationTypeOf, hasDeviceBuild, PLATFORMS, DEFAULT_PLATFORM } = require('../lib/patch-build');
const errorResponse = require('../lib/error-response');
const queue = require('../lib/build-queue');
const config = require('../lib/config');
const { describeBuilds, sysexFile } = require('../lib/patch-build');
const fs = require('fs');
const counters = require('../lib/counters');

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
 * No build of this platform yet. A signed-in user's request queues the compile and is answered 202 with the job's
 * state (to poll); within the cool-down after a failed compile it is a 404 that says so. Anonymous: the usual 404.
 */
const missingBuild = (req, res, patch, platform) => {
  if (!res.locals.authenticated || !config.buildQueue.interactive.onDemand) {
    throw { status: 404, public: true, message: `Build file not available for this patch (in sysex format, ${platform}).` };
  }
  const job = queue.request(patch, platform, new BuildModel(req.db));
  if (job.state === 'failed') {
    return res.status(404).json({ success: false, status: 404, message: `The ${platform} build failed.`, build: job });
  }
  res.setHeader('Retry-After', '10');
  return res.status(202).json({ success: true, status: 202, message: `The ${platform} build is ${job.state}.`, build: job });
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
      const served = result => { counters.count(req.db, patch._id, 'loads'); return result; }; // a build is served
      if (format === 'sysex' && platform !== DEFAULT_PLATFORM && !fs.existsSync(sysexFile(patch, platform))) {
        return missingBuild(req, res, patch, platform); // queue it for a signed-in user (ON_DEMAND_BUILDS), else the usual 404
      }
      if (format !== 'sysex') {
        return served(downloadBuild(patch, patchModel, stream, format, res, platform));
      }
      // Say which platform and compiler made the build (the last good build; see GET /patch/:id `builds`).
      return new BuildModel(req.db).getForPatch(patch._id).then(records => {
        const made = describeBuilds(patch, records, false).builds[platform];
        res.setHeader('X-Build-Platform', platform);
        if (made) {
          res.setHeader('X-Build-Compiler', made.compiler);
          res.setHeader('X-Build-Compiler-Image', made.compilerImage || '');
          res.setHeader('X-Build-Compiled-At', new Date(made.compiledAt).toISOString());
        }
        return served(downloadBuild(patch, patchModel, stream, format, res, platform));
      });
    })
    .catch(error => errorResponse(error, res));
});

/**
 * The state of the on-demand build of a patch, to poll after a 202.
 *
 * GET /builds/{patchId}/status[?platform=OWL3]
 *
 * `{ platform, state, ... }`: `ready` (the build file exists), or the queue's `queued`, `compiling`, `waiting`,
 * `failed`, or `none` (nothing queued, no build).
 */
router.get('/:id/status', requireValidPatchId, (req, res) => {
  let platform;
  try {
    platform = getPlatform(req.query.platform || 'OWL3');
  } catch (error) {
    return errorResponse(error, res);
  }
  new PatchModel(req.db).getById(req.params.id)
    .then(patch => {
      if (!patch) {
        throw { status: 404, public: true, message: 'Patch not found.' };
      }
      if (fs.existsSync(sysexFile(patch, platform))) {
        return res.json({ platform, state: 'ready' });
      }
      return res.json(queue.status(patch._id, platform) || { platform, state: 'none' });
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

      // A stored type wins over the main file, so the type is known before the sources are read.
      const compilationType = compilationTypeOf(patch, '');
      if (!hasDeviceBuild(compilationType)) {
        throw { status: 501, public: true, message: `A ${compilationType} patch has no device build yet.` };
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
