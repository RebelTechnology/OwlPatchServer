'use strict';

const router = require('express').Router();

const errorResponse = require('../lib/error-response');
const patchFiles = require('../lib/patch-files');
const { requireUser } = require('../middleware/session');

/**
 * Uploads source files for a patch that is not saved yet (any signed-in user).
 *
 * POST /uploads   multipart/form-data, field `files` (one or more), optional text field `fileUploadToken`
 *
 * The files go to a temporary directory that belongs to the user and the token. Without a token the API makes one
 * up; the answer's `fileUploadToken` is what the client sends again to add more files and, in the body of
 * POST /patches, to have the files moved to the new patch. Temporary directories expire (UPLOAD_TMP_MAX_AGE_SECONDS).
 *
 * 200 { fileUploadToken, files: [{ name, path, err, msg }] }
 */
router.post('/', requireUser('Access denied.'), (req, res) => {

  const user = res.locals.userInfo;

  patchFiles.parseMultipart(req)
    .then(upload => {
      if (!upload.files.length) {
        throw { message: 'No files uploaded.', status: 400, public: true };
      }
      let token = upload.fields.fileUploadToken;
      if (token === undefined) {
        token = patchFiles.newToken();
      } else if (!patchFiles.isValidToken(token)) {
        throw { message: 'Invalid file upload token.', status: 400, public: true };
      }
      return patchFiles.storeFiles(upload, patchFiles.tmpDirFor(user, token))
        .then(files => res.status(200).json({ fileUploadToken: token, files }));
    })
    .catch(error => errorResponse(error, res));
});

module.exports = router;
