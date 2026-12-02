'use strict';

const router = require('express').Router();

const Patch = require('../lib/patch');
const PatchModel = require('../models/patch');
const UserModel = require('../models/user');
const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const patchBuild = require('../lib/patch-build');
const fileNames = require('../lib/file-names');
const patchFiles = require('../lib/patch-files');
const policy = require('../lib/policy');
const { canonicalPatchId, isValidPatchId, requireValidPatchId } = require('../lib/ids');
const { requireUser } = require('../middleware/session');

const currentUser = res => (res.locals.authenticated ? res.locals.userInfo : null);

const tooManyFiles = patchFiles.tooManyFiles;

/**
 * Express tags every JSON answer it sends with a weak ETag of the body. On the file routes an ETag is only ever a
 * file's tag (set by the route), so JSON answers without one go out untagged.
 */
const fileTagsOnly = (req, res, next) => {
  res.json = body => {
    if (!res.get('Content-Type')) {
      res.type('json');
    }
    return res.end(JSON.stringify(body));
  };
  next();
};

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
      }
      // Get available builds
      Object.assign(patch, patchBuild.getInfo(patch));
      return patch;
    });
};

/**
 * Whether the user may change the patch: the owner (`author.wordpressId` is their wpUserId) or an admin.
 */
const canEdit = (user, patch) => user.isAdmin || (!!patch.author && !!patch.author.wordpressId && patch.author.wordpressId === user.wpUserId);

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
 * The file is shown as plain text and never run as anything else. `ETag` is the strong tag of the bytes (their
 * sha256), the one `PUT` takes in `If-Match`; a matching `If-None-Match` answers `304`.
 *
 * GET /patch/{id}/files/{name}, where the name may be `/`-separated (`lib/voice.pd`, lib/file-names.js)
 */
router.get('/:id/files/*name', fileTagsOnly, (req, res) => {
  if (!isValidPatchId(req.params.id) && !patchFiles.isTmpDir(req.params.id)) {
    return errorResponse({ public: true, status: 400, message: 'Invalid patch ID.' }, res);
  }
  const id = isValidPatchId(req.params.id) ? canonicalPatchId(req.params.id) : req.params.id;
  const name = fileNames.fromSegments(req.params.name);
  let stored = null;
  try {
    stored = name === null ? null : patchFiles.readWithTag(id, name);
  } catch (e) {
    return errorResponse(e, res);
  }
  if (!stored) {
    return errorResponse({ public: true, status: 404, message: 'File not found.' }, res);
  }
  res.set('ETag', stored.etag);
  const ifNoneMatch = req.get('If-None-Match');
  if (ifNoneMatch !== undefined && !patchFiles.noneMatch(ifNoneMatch, stored.etag)) {
    return res.status(304).end();
  }
  res.set({
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    'Content-Security-Policy': 'sandbox',
  });
  return res.status(200).send(stored.buffer);
});

/**
 * Writes one source file of a patch, with a precondition, so an editor never overwrites a change it has not seen:
 * the owner or an admin. The body is the file's bytes (any content type).
 *
 * PUT /patch/{id}/files/{name}, where the name may be `/`-separated (`lib/voice.pd`, lib/file-names.js)
 *
 * `If-Match: "<etag>"` replaces the file if its tag (from GET or the last PUT) is still that; `If-None-Match: *`
 * creates it if it does not exist, and appends its URL path to the patch's `github` list. `200` (replaced) or `201`
 * (created) `{ success, name, path, etag }` with `ETag`; `412` with the current `ETag` when the precondition fails;
 * `428` without one.
 */
router.put('/:id/files/*name', fileTagsOnly, requireValidPatchId, requireUser('Access denied (1).'), (req, res) => {

  const user = res.locals.userInfo;
  const { id } = req.params;
  const name = fileNames.fromSegments(req.params.name);
  if (name === null) {
    return errorResponse({ public: true, status: 400, message: 'Invalid file name.' }, res);
  }
  const patchModel = new PatchModel(req.db);
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const precondition = { ifMatch: req.get('If-Match'), ifNoneMatch: req.get('If-None-Match') };
  const urlPath = patchFiles.urlPath(id, name);

  patchModel.getById(id)
    .then(patch => {
      if (!patch) {
        throw { message: 'Patch not found.', status: 404, public: true };
      }
      if (!canEdit(user, patch)) {
        throw { message: 'You are not authorized to edit this patch.', status: 401, public: true };
      }
      return patchFiles.withFileLock(id, name, async () => {
        // A new name must not equal a listed one but for case, even if that file is gone (review F4).
        if (precondition.ifNoneMatch !== undefined
          && [ ...patchFiles.storedNamesOf(id, patch.github) ].some(listed => fileNames.differOnlyInCase(listed, name))) {
          throw patchFiles.inOtherCase();
        }
        const written = patchFiles.writeFileIfMatch(id, name, buffer, precondition);
        if (written.created) {
          let added = false;
          try {
            added = await patchModel.addFile(id, urlPath, config.uploads.maxFiles);
          } finally {
            if (!added) { // disk and `github` must agree
              patchFiles.removeFile(id, name);
            }
          }
          if (!added) {
            throw tooManyFiles();
          }
        }
        return written;
      });
    })
    .then(written => {
      res.set('ETag', written.etag);
      if (written.created) {
        res.set('Location', urlPath);
      }
      return res.status(written.created ? 201 : 200).json({ success: true, name, path: urlPath, etag: written.etag });
    })
    .catch(error => {
      if (error && error.status === 412 && error.etag) {
        res.set('ETag', error.etag);
      }
      return errorResponse(error, res);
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
  let stored = null; // the patch before the update

  Promise.resolve()
    .then(() => updatedPatch.generateSeoName()) // throws a validation error if the name is not a valid string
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
      stored = patch;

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
      // Disk and `github` agree: a stored file whose entry the update drops is deleted, under its file lock, so
      // emptying `github` never makes room for more files than the cap (review F2).
      const patchId = canonicalPatchId(String(stored._id));
      const kept = patchFiles.storedNamesOf(patchId, updatedPatch.github);
      const dropped = [ ...patchFiles.storedNamesOf(patchId, stored.github) ].filter(name => !kept.has(name));
      return Promise.all(dropped.map(name => patchFiles.withFileLock(patchId, name, () => patchFiles.removeFile(patchId, name))));
    })
    .then(() => {
      return patchModel.getById(updatedPatch._id);
    })
    .then(processPatch(req.db, user))
    .then(patch => {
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
