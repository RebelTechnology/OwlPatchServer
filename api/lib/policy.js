'use strict';

/**
 * The three security-relevant policy behaviours (docs/api.md, "Policy").
 *
 * Each is ONE function below. These are the active behaviours now; the old opt-in switches and their
 * "today" branches are gone. Nothing else in the API makes these decisions: routes call these functions.
 *
 * `user` is `res.locals.userInfo`: { id, wpUserId, displayName, isAdmin }.
 */

/**
 * (a) Who may set `author.wordpressId`.  [the author policy]
 *
 * Only an admin may set an author, and only to a wpUserId that exists in `users` (`400` on `author`
 * otherwise), on both POST /patches and PUT /patch/:id; everybody else is always the author.
 *
 * @param {Object} user
 * @param {*} requested - `author` from the request body
 * @param {boolean} isCreate - POST /patches (true) or PUT /patch/:id (false); kept for the call sites
 * @param {Set<number>} knownIds - wpUserIds in `users` that matter here (see `needsKnownUsers`)
 * @return {Object} the author to store, `{ wordpressId }`
 */
const chooseAuthor = (user, requested, isCreate, knownIds) => {
  const self = { wordpressId: user.wpUserId };
  const wanted = requested && typeof requested === 'object' ? requested.wordpressId : undefined;
  if (!user.isAdmin || !wanted) {
    return self;
  }
  if (!knownIds || !knownIds.has(wanted)) {
    throw { public: true, status: 400, type: 'not_valid', field: 'author', message: 'Unknown author.' };
  }
  return { wordpressId: wanted };
};

/** Whether `chooseAuthor` needs to know which wpUserIds exist (an admin naming an author). */
const needsKnownUsers = (user, requested) =>
  user.isAdmin && !!requested && typeof requested === 'object' && !!requested.wordpressId;

/**
 * (b) Fields a user may set: `downloadCount`, `starList`, `creationTimeUtc`.  [the server-owned-field policy]
 *
 * `downloadCount` and `starList` belong to the server (kept from the stored patch on PUT, empty on POST);
 * `creationTimeUtc` is settable by admins only (for the migration); `published` stays user-settable.
 *
 * @param {Object} patch - the incoming patch, changed in place
 * @param {?Object} existing - the stored patch (PUT) or null (POST)
 * @param {Object} user
 */
const restrictServerOwnedFields = (patch, existing, user) => {
  if (existing) {
    patch.downloadCount = existing.downloadCount;
    patch.starList = existing.starList;
    if (existing.previewAudio) { // the kept recording (DEL15) is set by the preview-audio route only
      patch.previewAudio = existing.previewAudio;
    } else {
      delete patch.previewAudio;
    }
    if (existing.forkOf) { // the link back to the original (DEL16) is set by the fork route only
      patch.forkOf = { id: existing.forkOf.id, seoName: existing.forkOf.seoName, name: existing.forkOf.name };
    } else {
      delete patch.forkOf;
    }
  } else {
    delete patch.downloadCount;
    delete patch.starList;
    delete patch.forkOf;
    delete patch.previewAudio;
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
 * (c) Who sees unpublished patches in lists and search.  [the private-patch policy]
 *
 * A private (unpublished) patch never appears in a list or search result, except that an authenticated
 * user still sees their own private patches (so My Patches can find them). Admins are not special here:
 * a list shows them published patches plus their own, so an admin's My Patches works without exposing
 * everyone else's drafts. Retrieval by direct link stays open to anyone (GET /patch/:id and ?seoName=
 * are never filtered); listing is where private patches are hidden.
 *
 * @param {?Object} user - null when anonymous
 * @return {Object} a MongoDB filter to add to a list query
 */
const visibleFilter = user => {
  const filter = [ { published: true } ];
  if (user) {
    filter.push({ 'author.wordpressId': user.wpUserId });
  }
  return { $or: filter };
};

/**
 * (d) Who may create, change and delete collections, and see unpublished ones.  [the collection policy]
 *
 * Administrators and editors (`users.isEditor`, set in the database; no login claim sets it). Everybody else,
 * anonymous included, sees published collections only.
 *
 * @param {?Object} user - null when anonymous
 * @return {boolean}
 */
const canEditCollections = user => !!user && (!!user.isAdmin || !!user.isEditor);

module.exports = { canEditCollections, chooseAuthor, needsKnownUsers, restrictServerOwnedFields, visibleFilter };
