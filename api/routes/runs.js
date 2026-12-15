'use strict';

const router = require('express').Router();

const PatchModel = require('../models/patch');
const BuildModel = require('../models/build');
const RunModel = require('../models/run');
const runs = require('../lib/runs');
const errorResponse = require('../lib/error-response');
const { describeBuilds, PLATFORMS } = require('../lib/patch-build');
const { isValidPatchId, requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');
const { runsRateLimit } = require('../lib/runs-rate-limit');

/**
 * POST /runs   { patchId, platform?, device, firmware?, cpu?, mem?, result: 'works'|'fails', note? }
 * Signed-in users only, at most RUNS_RATE_LIMIT per user per window (429 above). The compiler fields and the time are filled in here. 201 { success, result: run }.
 */
router.post('/', requireUser('Access denied.'), runsRateLimit, (req, res) => Promise.resolve()
  .then(() => {
    if (!isValidPatchId(req.body.patchId)) {
      throw { public: true, status: 400, type: 'not_valid', field: 'patchId', message: 'Invalid patch ID.' };
    }
    return runs.parseRun(req.body, PLATFORMS);
  })
  .then(fields => new PatchModel(req.db).getById(req.body.patchId).then(patch => {
    if (!patch) {
      throw { public: true, status: 404, message: 'Patch not found.' };
    }
    return new BuildModel(req.db).getForPatch(patch._id).then(records => {
      const made = describeBuilds(patch, records, false).builds[fields.platform];
      if (!made) {
        throw { public: true, status: 400, type: 'not_valid', field: 'platform', message: `The patch has no ${fields.platform} build.` };
      }
      return new RunModel(req.db).insert(Object.assign({
        patchId: String(patch._id),
        userId: res.locals.userInfo.id,
        compilerImage: made.compilerImage || '',
        compilerCommit: made.compilerCommit || '',
        buildCompiledAt: made.compiledAt,
        at: new Date(),
      }, fields));
    });
  }))
  .then(run => res.status(201).json({ success: true, result: runs.publicRun(run) }))
  .catch(error => errorResponse(error, res)));

/**
 * GET /runs/:patchId   Public. { success, result: { runs, changes } }: `runs` is the latest run per device,
 * platform and compiler, newest first; `changes` the latest rise in CPU or memory per device and platform
 * after a compiler change.
 */
router.get('/:id', requireValidPatchId, (req, res) => new RunModel(req.db).forPatch(req.params.id)
  .then(stored => {
    const latest = new Map();
    runs.changes(stored).forEach(change => latest.set(`${change.device}|${change.platform}`, change));
    res.status(200).json({
      success: true,
      result: { runs: runs.latestRuns(stored), changes: [ ...latest.values() ].filter(c => c.rose) },
    });
  })
  .catch(error => errorResponse(error, res)));

module.exports = router;
