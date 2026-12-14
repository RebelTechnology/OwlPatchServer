'use strict';

const router = require('express').Router();

const errorResponse = require('../lib/error-response');
const composition = require('../lib/composition');
const CompositionModel = require('../models/composition');
const { requireUser } = require('../middleware/session');
const { buildComposition, serialisedPerComposition } = require('../lib/composition-build');
const { PLATFORMS, DEFAULT_PLATFORM } = require('../lib/patch-build');

const OBJECT_ID = /^[0-9a-f]{24}$/;

const full = doc => ({
  id: String(doc._id),
  name: doc.name,
  descriptor: doc.descriptor,
  boxes: doc.boxes,
  built: doc.built || null,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const summary = doc => ({
  id: String(doc._id),
  name: doc.name,
  boxCount: doc.descriptor.chain.length,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const checkId = id => {
  if (!OBJECT_ID.test(id)) {
    throw { public: true, status: 404, message: 'Composition not found.' };
  }
  return id;
};

const found = doc => {
  if (!doc) {
    throw { public: true, status: 404, message: 'Composition not found.' };
  }
  return doc;
};

router.use(requireUser('Access denied.'));

/** GET /compositions   200 { success, result: [ { id, name, boxCount, createdAt, updatedAt } ] }, most recently updated first. */
router.get('/', (req, res) => new CompositionModel(req.db).list(String(res.locals.userInfo.id))
  .then(docs => res.status(200).json({ success: true, result: docs.map(summary) }))
  .catch(error => errorResponse(error, res)));

/** POST /compositions   { name, descriptor, boxes }   201 { success, result: composition }, 400, 409 at the cap. */
router.post('/', (req, res) => Promise.resolve()
  .then(() => composition.parse(req.body))
  .then(fields => new CompositionModel(req.db).insert(String(res.locals.userInfo.id), fields))
  .then(doc => res.status(201).json({ success: true, result: full(doc) }))
  .catch(error => errorResponse(error, res)));

/** GET /compositions/:id   200 { success, result: composition }, 404 (also for another user's). */
router.get('/:id', (req, res) => Promise.resolve()
  .then(() => new CompositionModel(req.db).get(String(res.locals.userInfo.id), checkId(req.params.id)))
  .then(doc => res.status(200).json({ success: true, result: full(found(doc)) }))
  .catch(error => errorResponse(error, res)));

/** PUT /compositions/:id   { name, descriptor, boxes }   200 { success, result: composition }, 400, 404. */
router.put('/:id', (req, res) => Promise.resolve()
  .then(() => {
    checkId(req.params.id);
    return composition.parse(req.body);
  })
  .then(fields => new CompositionModel(req.db).update(String(res.locals.userInfo.id), req.params.id, fields))
  .then(doc => res.status(200).json({ success: true, result: full(found(doc)) }))
  .catch(error => errorResponse(error, res)));

/**
 * POST /compositions/:id/build   { platform?: 'OWL2' | 'OWL3' }
 *
 * Builds the composition with the compiler service and stores the result as a patch of the user's own; see
 * lib/composition-build.js. A failed build is 200 with `success: false`, as PUT /builds/:id answers it.
 */
router.post('/:id/build', (req, res) => Promise.resolve()
  .then(() => {
    checkId(req.params.id);
    const platform = String((req.body && req.body.platform) || DEFAULT_PLATFORM).toUpperCase();
    if (!PLATFORMS.includes(platform)) {
      throw { public: true, status: 400, message: 'Invalid platform.' };
    }
    return platform;
  })
  .then(platform => {
    const user = res.locals.userInfo;
    const compositions = new CompositionModel(req.db);
    // The composition is read inside the lock, so a build that waited sees the patch the one before it stored.
    return serialisedPerComposition(req.params.id, () => compositions.get(String(user.id), req.params.id)
      .then(doc => buildComposition(found(doc), user, req.db, platform, { compositions })))
      .then(response => {
        process.stdout.write(`Compiling composition ${req.params.id} (${platform}): ${response.success ? 'success' : 'failure'}\n`);
        res.status(200).json(response);
      });
  })
  .catch(error => {
    if (error && error.status === 503 && error.retryAfter) {
      res.setHeader('Retry-After', String(error.retryAfter));
    }
    return errorResponse(error, res);
  }));

module.exports = router;
