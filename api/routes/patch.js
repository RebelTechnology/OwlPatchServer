'use strict';

const router = require('express').Router();

const Patch = require('../lib/patch');
const PatchModel = require('../models/patch');
const UserModel = require('../models/user');
const BuildModel = require('../models/build');
const errorResponse = require('../lib/error-response');
const patchBuild = require('../lib/patch-build');
const patchFiles = require('../lib/patch-files');
const policy = require('../lib/policy');
const counters = require('../lib/counters');
const publishCheck = require('../lib/publish-check');
const { publicProfile } = require('../lib/profile');
const { isValidPatchId, requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');

const currentUser = res => (res.locals.authenticated ? res.locals.userInfo : null);

/**
 * Convenience function to process patch data as retrieved from the database and
 * add some extra fields to it: the author's display name (from `users`) and the available builds.
 *
 * A private patch stays retrievable by direct link for anyone (private-patch policy); only listing hides it.
 *
 * @param  {Object} db
 * @param  {?Object} user - the caller (unused here; kept for the call sites)
 * @return {function(Object): Promise<Patch>}
 */
const processPatch = (db, user) => result => {
  // `canEdit` is defined below; it is only called when a request is served.

  if (!result) {
    throw { message: 'Patch not found.', status: 404, public: true };
  }

  const patch = result;

  // A patch may have no author at all (one live patch has none: docs/bugfixes.md).
  let p = Promise.resolve();
  if (patch.author && patch.author.wordpressId) {
    p = new UserModel(db).getByWpUserId(patch.author.wordpressId);
  }
  return p
    .then(author => {
      if (author && author.displayName) {
        patch.author.name = author.displayName;
        Object.assign(patch.author, publicProfile(author));
      }
      // Get available builds: the files, and per platform the last good build with its compiler. Only the
      // patch's author (or an admin) is told about a failed compile and its log.
      Object.assign(patch, patchBuild.getInfo(patch));
      return new BuildModel(db).getForPatch(patch._id).then(records => {
        Object.assign(patch, patchBuild.describeBuilds(patch, records, !!user && canEdit(user, patch)));
        return patch;
      });
    });
};

/**
 * Whether the user may change the patch: the owner (`author.wordpressId` is their wpUserId) or an admin.
 */
const canEdit = (user, patch) => user.isAdmin || (!!patch.author && !!patch.author.wordpressId && patch.author.wordpressId === user.wpUserId);

/**
 * Refuses (422, every failing check listed) a change from private to published unless the patch passes the
 * publish checks. Only for a caller who may edit the patch (anyone else gets the usual 401 later); a patch that is
 * already published, or stays private, is not checked.
 */
const checkPublishable = (patchModel, user, candidate) => {
  if (!publishCheck.wantsPublished(candidate.published) || !/^[0-9a-f]{24}$/i.test(String(candidate._id))) {
    return null;
  }
  return patchModel.getById(candidate._id).then(existing => {
    if (!existing || existing.published || !canEdit(user, existing)) {
      return null;
    }
    const error = publishCheck.refusal(
      { description: candidate.description, instructions: candidate.instructions, parameters: candidate.parameters },
      { hasSysex: patchBuild.hasSysexBuild({ seoName: candidate.seoName }) });
    if (error) {
      throw error;
    }
    return null;
  });
};

/**
 * Retrieves a patch by its SEO name.
 *
 * GET /patch/?seoName=value
 */
router.get('/', (req, res) => {

  if (!req.query.seoName || typeof req.query.seoName !== 'string') {
    return errorResponse({ public: true, status: 400, message: 'Invalid seoName.' }, res);
  }

  const patchModel = new PatchModel(req.db);
  patchModel
    .getBySeoName(req.query.seoName)
    .then(processPatch(req.db, currentUser(res)))
    .then(patch => res.status(200).json({ success: true, result: patch }))
    .catch(error => errorResponse(error, res));
});

/**
 * Serves a source file of a patch (or one uploaded for a patch that is not saved yet).
 * The file is shown as plain text and never run as anything else.
 *
 * GET /patch/{id}/files/{name}
 */
router.get('/:id/files/:name', (req, res) => {
  const { id, name } = req.params;
  if (!isValidPatchId(id) && !patchFiles.isTmpDir(id)) {
    return errorResponse({ public: true, status: 400, message: 'Invalid patch ID.' }, res);
  }
  const file = patchFiles.filePath(id, name);
  if (!file) {
    return errorResponse({ public: true, status: 404, message: 'File not found.' }, res);
  }
  res.set({
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    'Content-Security-Policy': 'sandbox',
  });
  res.sendFile(file.name, { root: file.root, dotfiles: 'deny', headers: {}, cacheControl: false }, error => {
    if (error && !res.headersSent) {
      res.removeHeader('Content-Disposition');
      errorResponse({ public: true, status: 404, message: 'File not found.' }, res);
    }
  });
});

/**
 * Retrieves a single patch.
 *
 * GET /patch/{id}
 */
router.get('/:id', requireValidPatchId, (req, res) => {
  const patchModel = new PatchModel(req.db);
  patchModel
    .getById(req.params.id)
    .then(processPatch(req.db, currentUser(res)))
    .then(patch => res.status(200).json({ success: true, result: patch }))
    .catch(error => errorResponse(error, res));
});

/**
 * Updates a patch.
 *
 * PUT /patch/{id}
 */
router.put('/:id', requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;

  const patchModel = new PatchModel(req.db);
  const updatedPatch = new Patch();
  Object.assign(updatedPatch, req.body.patch);

  Promise.resolve()
    .then(() => updatedPatch.generateSeoName()) // throws a validation error if the name is not a valid string
    .then(() => checkPublishable(patchModel, user, updatedPatch)) // private -> published needs the publish checks (DEL10)
    .then(() => updatedPatch.validate()) // will throw an error if patch is not valid
    .then(() => patchModel.patchNameTaken(updatedPatch.name, updatedPatch.seoName, updatedPatch._id))
    .then(nameAlreadyTaken => {
      if (nameAlreadyTaken) {
        throw { message: 'Patch name already taken.', status: 400, type: 'not_valid', field: 'name', public: true };
      }

      // Retrieve patch before updating it
      return patchModel.getById(updatedPatch._id); // FIXME - Use findOneAndUpdate() for atomic update instead
    })
    .then(patch => {

      if (!patch) {
        throw { message: 'Patch not found!', status: 400, public: true };
      }

      if (!canEdit(user, patch)) {
        throw { message: 'You are not authorized to edit this patch.', status: 401, public: true };
      }

      // The author: see lib/policy.js (author policy).
      const requestedAuthor = updatedPatch.author;
      const known = policy.needsKnownUsers(user, requestedAuthor)
        ? new UserModel(req.db).getByWpUserIds([ requestedAuthor.wordpressId ]).then(users => new Set(users.keys()))
        : Promise.resolve(null);
      return known.then(knownIds => {
        updatedPatch.sanitize();
        updatedPatch.author = policy.chooseAuthor(user, requestedAuthor, false, knownIds);
        policy.restrictServerOwnedFields(updatedPatch, patch, user); // server-owned fields

        if (!user.isAdmin) {
          updatedPatch.creationTimeUtc = patch.creationTimeUtc;
        } else if (!updatedPatch.creationTimeUtc) {
          updatedPatch.creationTimeUtc = patch.creationTimeUtc;
        }

        return patchModel.update(updatedPatch._id, updatedPatch);
      });
    })
    .then(() => {
      return patchModel.getById(updatedPatch._id);
    })
    .then(processPatch(req.db, user))
    .then(patch => {
      counters.count(req.db, updatedPatch._id, 'stores');
      const response = {
        message: 'Patch updated.',
        patch: patch, // send updated patch back to the client so patch state is updated
        _id: updatedPatch._id,
        seoName: updatedPatch.seoName,
        success: true,
      };
      return res.status(200).json(response);
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Deletes a patch, and its source files.
 *
 * DELETE /patch/{id}
 */
router.delete('/:id', requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;
  const patchModel = new PatchModel(req.db);
  const id = req.params.id;

  // Retrieve patch before deleting it
  patchModel.getById(id) // FIXME - Use findOneAndDelete() for atomic delete instead
    .then(patch => {

      if (!patch) {
        throw { message: 'Patch not found.', status: 404, public: true };
      }

      if (!canEdit(user, patch)) {
        throw { message: 'You are not authorized to delete this patch.', status: 401, public: true };
      }

      return patchModel.delete(id); // Actually delete patch
    })
    .then(() => new BuildModel(req.db).removeForPatch(id))
    .then(() => {
      patchFiles.removeDir(id);
      return res.status(200).json({ success: true, message: 'Patch deleted successfully.' });
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Add the authenticated user's star to the patch by Id
 *
 * POST /patch/{id}/star
 */
router.post('/:id/star', requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;
  const id = req.params.id;
  const star = {
    userId : user.wpUserId,
    timeStamp : new Date().getTime()
  };

  const patchModel = new PatchModel(req.db);
  patchModel.getById(id)
    .then(patch => {
      if (!patch) {
        throw { message: 'Patch not found.', status: 404, public: true };
      }
      return patchModel.addStar(id, star);
    })
    .then(result => {

      if (!result.ok) {
        throw { message: 'Starring failed.', status: 400, public: true };
      }

      return res.status(200).json( {success: true, result: star});
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Remove the authenticated user's star from the specified patch by Id
 *
 * DELETE /patch/{id}/star
 */
router.delete('/:id/star', requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;
  const id = req.params.id;
  const star = {
    userId : user.wpUserId
  };

  const patchModel = new PatchModel(req.db);
  patchModel.removeStar(id, star)
    .then(result => {

      if (!result.ok) {
        throw { message: 'Removing star failed.', status: 400, public: true };
      }

      return res.status(200).json( {success: true});
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Uploads one or more source files for a patch (the owner or an admin).
 *
 * POST /patch/{id}/files   multipart/form-data, field `files` (one or more)
 *
 * 200 { files: [{ name, path, err, msg }] }, one entry per file; `path` is the URL path the file is served
 * under, to be added to the patch's `github` list when the patch is saved.
 */
router.post('/:id/files', requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;
  const id = req.params.id;
  const patchModel = new PatchModel(req.db);

  patchModel.getById(id)
    .then(patch => {
      if (!patch) {
        throw { message: 'Patch not found.', status: 404, public: true };
      }
      if (!canEdit(user, patch)) {
        throw { message: 'You are not authorized to edit this patch.', status: 401, public: true };
      }
      return patchFiles.parseMultipart(req);
    })
    .then(upload => {
      if (!upload.files.length) {
        throw { message: 'No files uploaded.', status: 400, public: true };
      }
      return patchFiles.storeFiles(upload, id);
    })
    .then(files => res.status(200).json({ files }))
    .catch(error => errorResponse(error, res));
});

module.exports = router;
