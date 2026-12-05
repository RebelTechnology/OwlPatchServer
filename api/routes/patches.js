'use strict';

const router = require('express').Router();
const monk = require('monk');

const Patch = require('../lib/patch');
const PatchModel = require('../models/patch');
const UserModel = require('../models/user');
const errorResponse = require('../lib/error-response');
const config = require('../lib/config');
const patchFiles = require('../lib/patch-files');
const policy = require('../lib/policy');
const counters = require('../lib/counters');
const publishCheck = require('../lib/publish-check');
const { DEFAULT_LICENCE } = require('../lib/licence');
const { requireUser } = require('../middleware/session');

/**
 * Retrieves all patches.
 *
 * GET /patches
 *
 * Possible GET parameters:
 * * author.name
 * * author.wordpressId
 *
 * Private (unpublished) patches are excluded from the list, except the caller's own: see lib/policy.js.
 */
router.get('/', (req, res) => {
  const patchModel = new PatchModel(req.db);
  const user = res.locals.authenticated ? res.locals.userInfo : null;
  return patchModel.find(req.query, policy.visibleFilter(user))
    .then(result => {
      var response = { count: result.length, result, success: true };
      return res.status(200).json(response);
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Creates a new patch.
 *
 * POST /patches
 *
 * Body: { patch: {...}, fileUploadToken?: string }. `fileUploadToken` is the token of POST /uploads: the files
 * uploaded under it move to the new patch, and their URLs in `github` are rewritten to the patch's.
 */
router.post('/', requireUser('Access denied.'), (req, res) => {

  const patchModel = new PatchModel(req.db);
  const newPatch = new Patch();
  Object.assign(newPatch, req.body.patch);
  delete newPatch.forkOf; // server-owned (DEL16)

  const user = res.locals.userInfo;
  const isAdmin = user.isAdmin;
  const requestedAuthor = newPatch.author;

  const token = req.body.fileUploadToken;
  if (token !== undefined && !patchFiles.isValidToken(token)) {
    return errorResponse({ public: true, status: 400, message: 'Invalid file upload token.' }, res);
  }

  const known = policy.needsKnownUsers(user, requestedAuthor)
    ? new UserModel(req.db).getByWpUserIds([ requestedAuthor.wordpressId ]).then(users => new Set(users.keys()))
    : Promise.resolve(null);

  let adopted;
  known
    .then(knownIds => {
      // The author: see lib/policy.js (author policy).
      newPatch.author = policy.chooseAuthor(user, requestedAuthor, true, knownIds);
      policy.restrictServerOwnedFields(newPatch, null, user); // server-owned fields
      if (!newPatch.name) {
        newPatch.generateRandomName();
      }
    })
    .then(() => newPatch.generateSeoName()) // throws a validation error if the name is not a valid string
    .then(() => {
      if (newPatch.licence === undefined) {
        newPatch.licence = DEFAULT_LICENCE; // new patches only; existing patches are never given one
      }
    })
    .then(() => newPatch.validate()) // will throw an error if patch is not valid
    .then(() => {
      // A new patch has no build, so it can never pass the publish checks (DEL10, issue33): same 422 as PUT.
      if (publishCheck.wantsPublished(newPatch.published)) {
        const error = publishCheck.refusal(newPatch, { hasSysex: false });
        if (error) {
          throw error;
        }
      }
    })
    .then(() => patchModel.patchNameTaken(newPatch.name, newPatch.seoName))
    .then(nameAlreadyTaken => {
      if (nameAlreadyTaken) {
        throw { message: 'Patch name already taken.', status: 400, type: 'not_valid', field: 'name', public: true };
      }

      newPatch.sanitize();

      // The patch gets its id now, so that the URLs of files uploaded before the patch existed can be
      // rewritten before it is stored.
      newPatch._id = monk.id();
      if (token !== undefined) {
        adopted = patchFiles.adoptTmp(patchFiles.tmpDirFor(user, token), String(newPatch._id), newPatch.github);
        newPatch.github = adopted.github;
      }

      // Set patch creation date
      const now = new Date().getTime();
      if (!isAdmin || !newPatch.creationTimeUtc) {
        newPatch.creationTimeUtc = now;
      }

      return patchModel.insert(newPatch);
    })
    .then(patch => {
      if (adopted) {
        try {
          adopted.move();
        } catch (e) {
          process.stderr.write(`could not move the uploaded files to patch ${patch._id}: ${e.message}\n`);
        }
      }
      counters.count(req.db, patch._id, 'stores');
      return res.status(200).json({
        message: 'New patch saved.',
        patch: patch,
        _id: patch._id,
        seoName: patch.seoName,
        url: `${config.publicBaseUrl}/patch/${patch.seoName}`,
        success: true,
      });
    })
    .catch(error => errorResponse(error, res));
});

module.exports = router;
