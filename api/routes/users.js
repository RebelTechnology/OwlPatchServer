'use strict';

const fs = require('fs');
const router = require('express').Router();

const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const patchFiles = require('../lib/patch-files');
const profile = require('../lib/profile');
const UserModel = require('../models/user');

const parseId = value => (/^[1-9]\d{0,15}$/.test(value) ? parseInt(value, 10) : null);

/** 400 for a malformed user id, 401 for anonymous, 401 for anybody but the user themselves. */
const requireOwner = (req, res, next) => {
  const wpUserId = parseId(req.params.wpUserId);
  if (wpUserId === null) {
    return errorResponse({ public: true, status: 400, message: 'Invalid user ID.' }, res);
  }
  if (!res.locals.authenticated) {
    return errorResponse({ public: true, status: 401, message: 'Access denied.' }, res);
  }
  if (res.locals.userInfo.wpUserId !== wpUserId) { // not even an administrator: a profile is the user's own
    return errorResponse({ public: true, status: 401, message: 'You are not authorized to edit this profile.' }, res);
  }
  req.wpUserId = wpUserId;
  return next();
};

const profileOf = user => Object.assign({ wpUserId: user.wpUserId, name: user.displayName }, profile.publicProfile(user));

/**
 * The public profile of a user.
 *
 * GET /users/:wpUserId   200 { success, result: { wpUserId, name, blurb?, website?, avatarUrl? } }
 */
router.get('/:wpUserId', (req, res) => {
  const wpUserId = parseId(req.params.wpUserId);
  if (wpUserId === null) {
    return errorResponse({ public: true, status: 400, message: 'Invalid user ID.' }, res);
  }
  return new UserModel(req.db).getByWpUserId(wpUserId)
    .then(user => {
      if (!user) {
        throw { public: true, status: 404, message: 'User not found.' };
      }
      return res.status(200).json({ success: true, result: profileOf(user) });
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Sets the blurb, the website, the SoundCloud, Bandcamp and GitHub links and the community username. Only the fields in the body change; an empty string or null clears one.
 *
 * PUT /users/:wpUserId/profile   { blurb?, website?, soundcloud?, bandcamp?, github?, community? }
 */
router.put('/:wpUserId/profile', requireOwner, (req, res) => {
  const users = new UserModel(req.db);
  return Promise.resolve()
    .then(() => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const set = {};
      const unset = {};
      [ [ 'blurb', profile.cleanBlurb ], [ 'website', profile.cleanWebsite ],
        [ 'soundcloud', profile.cleanSoundcloud ], [ 'bandcamp', profile.cleanBandcamp ],
        [ 'github', profile.cleanGithub ], [ 'community', profile.cleanCommunity ] ].forEach(([ field, clean ]) => {
        if (Object.prototype.hasOwnProperty.call(body, field)) {
          const value = clean(body[field]);
          if (value === null) {
            unset[field] = '';
          } else {
            set[field] = value;
          }
        }
      });
      const update = {};
      if (Object.keys(set).length) {
        update.$set = set;
      }
      if (Object.keys(unset).length) {
        update.$unset = unset;
      }
      return Object.keys(update).length ? users.updateProfile(req.wpUserId, update) : null;
    })
    .then(() => users.getByWpUserId(req.wpUserId))
    .then(user => res.status(200).json({ success: true, result: profileOf(user) }))
    .catch(error => errorResponse(error, res));
});

/**
 * Sets the avatar. multipart/form-data, one file part named `avatar`.
 *
 * POST /users/:wpUserId/avatar
 */
router.post('/:wpUserId/avatar', requireOwner, (req, res) => {
  const users = new UserModel(req.db);
  return patchFiles.parseMultipart(req, { field: 'avatar', maxFileBytes: config.uploads.maxAvatarBytes, maxFiles: 1 })
    .then(upload => {
      const file = upload.files[0];
      return profile.storeAvatar(req.wpUserId, file && file.buffer, file && file.truncated);
    })
    .then(avatar => users.getByWpUserId(req.wpUserId).then(user => {
      return users.updateProfile(req.wpUserId, { $set: { avatar } })
        .then(() => profile.removeAvatar(user.avatar))
        .then(() => users.getByWpUserId(req.wpUserId));
    }))
    .then(user => res.status(200).json({ success: true, result: profileOf(user) }))
    .catch(error => errorResponse(error, res));
});

/**
 * Removes the avatar.
 *
 * DELETE /users/:wpUserId/avatar
 */
router.delete('/:wpUserId/avatar', requireOwner, (req, res) => {
  const users = new UserModel(req.db);
  return users.getByWpUserId(req.wpUserId)
    .then(user => users.updateProfile(req.wpUserId, { $unset: { avatar: '' } })
      .then(() => profile.removeAvatar(user.avatar))
      .then(() => users.getByWpUserId(req.wpUserId)))
    .then(user => res.status(200).json({ success: true, result: profileOf(user) }))
    .catch(error => errorResponse(error, res));
});

/**
 * The avatar image, with the type found from its bytes; never HTML.
 *
 * GET /users/:wpUserId/avatar
 */
router.get('/:wpUserId/avatar', (req, res) => {
  const wpUserId = parseId(req.params.wpUserId);
  if (wpUserId === null) {
    return errorResponse({ public: true, status: 400, message: 'Invalid user ID.' }, res);
  }
  return new UserModel(req.db).getByWpUserId(wpUserId)
    .then(user => {
      const file = user && user.avatar && profile.avatarPath(user.avatar.name);
      if (!file || !fs.existsSync(file)) {
        throw { public: true, status: 404, message: 'Avatar not found.' };
      }
      res.set({
        'Content-Type': user.avatar.type,
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'public, max-age=300',
      });
      return res.sendFile(file, { dotfiles: 'allow', headers: {}, cacheControl: false }, error => {
        if (error && !res.headersSent) {
          errorResponse({ public: true, status: 404, message: 'Avatar not found.' }, res);
        }
      });
    })
    .catch(error => errorResponse(error, res));
});

module.exports = router;
