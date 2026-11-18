'use strict';

/**
 * The three security-relevant behaviours of ESC1 (open, decided by the operator).
 *
 * Each is ONE function below, and each keeps TODAY's behaviour unless its flag in `config.policy`
 * (environment variable in brackets) is switched on, which applies the proposal in docs/api.md
 * ("Decisions for the operator"). Nothing else in the API makes these decisions: routes call these functions.
 * When ESC1 is answered, change the default of the flag in lib/config.js (or delete the old branch).
 *
 * `user` is `res.locals.userInfo`: { id, wpUserId, displayName, isAdmin }.
 */

const config = require('./config');

/**
 * (a) Who may set `author.wordpressId`.  [POLICY_STRICT_AUTHOR]
 *
 * Today (flag off):
 * - POST /patches: an admin who sends `author.wordpressId` gets `{}` as author, which validation then refuses
 *   (`Illegal author schema (1).`): the feature cannot work. Everybody else, and an admin without it, is the author.
 * - PUT /patch/:id: a non-admin is the author; an admin's `author` is trusted as sent, with no check.
 * Flag on: only an admin may set an author, only to a wpUserId that exists in `users` (`400` on `author`
 * otherwise), on both POST and PUT; everybody else is always the author.
 *
 * @param {Object} user
 * @param {*} requested - `author` from the request body
 * @param {boolean} isCreate - POST /patches (true) or PUT /patch/:id (false)
 * @param {Set<number>} knownIds - wpUserIds in `users` that matter here (see `needsKnownUsers`)
 * @return {Object} the author to store, `{ wordpressId }` or what the admin sent
 */
const chooseAuthor = (user, requested, isCreate, knownIds) => {
  const self = { wordpressId: user.wpUserId };
  const wanted = requested && typeof requested === 'object' ? requested.wordpressId : undefined;
  if (config.policy.strictAuthor) {
    if (!user.isAdmin || !wanted) {
      return self;
    }
    if (!knownIds || !knownIds.has(wanted)) {
      throw { public: true, status: 400, type: 'not_valid', field: 'author', message: 'Unknown author.' };
    }
    return { wordpressId: wanted };
  }
  if (isCreate) {
    return user.isAdmin && wanted ? {} : self; // `{}` is refused by validation, as today
  }
  return user.isAdmin ? requested : self;
};

/** Whether `chooseAuthor` needs to know which wpUserIds exist (flag on, admin naming an author). */
const needsKnownUsers = (user, requested) =>
  config.policy.strictAuthor && user.isAdmin && !!requested && typeof requested === 'object' && !!requested.wordpressId;

/**
 * (b) Fields a user may set: `downloadCount`, `starList`, `published`, `creationTimeUtc`.  [POLICY_SERVER_OWNED_FIELDS]
 *
 * Today (flag off): all accepted from the body of any signed-in user (and only `creationTimeUtc` is restricted to
 * admins). Flag on: `downloadCount` and `starList` belong to the server (kept from the stored patch on PUT, empty on
 * POST), `creationTimeUtc` is settable by admins only; `published` stays user-settable.
 *
 * @param {Object} patch - the incoming patch, changed in place
 * @param {?Object} existing - the stored patch (PUT) or null (POST)
 * @param {Object} user
 */
const restrictServerOwnedFields = (patch, existing, user) => {
  if (!config.policy.serverOwnedFields) {
    return;
  }
  if (existing) {
    patch.downloadCount = existing.downloadCount;
    patch.starList = existing.starList;
  } else {
    delete patch.downloadCount;
    delete patch.starList;
  }
  if (!user.isAdmin) {
    if (existing) {
      patch.creationTimeUtc = existing.creationTimeUtc;
    } else {
      delete patch.creationTimeUtc;
    }
  }
};

/**
 * (c) Who sees unpublished patches (GET /patches, GET /patch/:id, GET /patch/?seoName=).  [POLICY_HIDE_UNPUBLISHED]
 *
 * Today (flag off): everybody sees all of them (a FIXME in the old route). Flag on: published patches, plus the
 * caller's own, plus all for admins.
 *
 * @param {?Object} user - null when anonymous
 * @return {?Object} a MongoDB filter to add to a list query, or null for no restriction
 */
const visibleFilter = user => {
  if (!config.policy.hideUnpublished || (user && user.isAdmin)) {
    return null;
  }
  const filter = [ { published: true } ];
  if (user) {
    filter.push({ 'author.wordpressId': user.wpUserId });
  }
  return { $or: filter };
};

/**
 * The same rule for one stored patch.
 *
 * @param {?Object} user
 * @param {Object} patch
 * @return {boolean}
 */
const canView = (user, patch) => {
  if (!config.policy.hideUnpublished || patch.published || (user && user.isAdmin)) {
    return true;
  }
  return !!user && !!patch.author && patch.author.wordpressId === user.wpUserId;
};

module.exports = { chooseAuthor, needsKnownUsers, restrictServerOwnedFields, visibleFilter, canView };
