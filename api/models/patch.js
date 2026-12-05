'use strict';

const monk = require('monk');
const escapeStringRegexp = require('escape-string-regexp');

const Patch = require('../lib/patch');
const config = require('../lib/config');
const { compilationTypeOf } = require('../lib/patch-build');

const summaryFields = {
  '_id':                1,
  'name':               1,
  'author.name':        1,
  'author.url':         1,
  'author.wordpressId': 1,
  'tags':               1,
  'seoName':            1,
  'creationTimeUtc':    1,
  'published':          1,
  'description':        1,
  'downloadCount':      1,
  'starList':           1
};

/**
 * A list entry: the summary fields, plus `compilationType` as the build decides it (lib/patch-build.js
 * compilationTypeOf: the stored type, or the main file's extension), so a client can tell a Pd patch (`pd`, `heavy`
 * or `pdlang`) from the others without opening each. The `github` list itself is not part of the summary.
 */
const summary = doc => {
  const github = Array.isArray(doc.github) ? doc.github : [];
  const mainFile = typeof github[0] === 'string' ? github[0].split('/').pop() : '';
  const result = Object.assign({}, doc, { compilationType: compilationTypeOf(doc, mainFile) });
  delete result.github;
  return result;
};

/**
 * Patch model.
 */
class PatchModel {

  /**
   * Class constructor.
   *
   * @param {Object} db
   */
  constructor(db) {
    this._collection = db.get(config.mongo.collection);
  }

  /**
   * Returns all patches that match the given query.
   *
   * @param {Object} filters - A key/value map for filtering patches. At present
   *                           these fields are supported: 'author.name' and
   *                           'author.wordpressId'
   * @param {?Object} visible - extra MongoDB filter from lib/policy.js (which patches the caller may see), or null
   * @return {Promise<Array<Patch>>}
   */
  find(filters = {}, visible = null) {
    const queryFilter = { $match: {}};
    if (visible) {
      Object.assign(queryFilter.$match, visible);
    }
    if (filters['author.name'] && typeof filters['author.name'] === 'string') {
      queryFilter.$match['author.name'] = filters['author.name'];
    }
    if (filters['author.wordpressId'] && typeof filters['author.wordpressId'] === 'string') {
      // Stored as a number (see Patch validation), so a string never matches.
      // A value that is not a number matches nothing, as before.
      const wordpressId = /^\d+$/.test(filters['author.wordpressId']) ? parseInt(filters['author.wordpressId'], 10) : filters['author.wordpressId'];
      queryFilter.$match['author.wordpressId'] = wordpressId;
    }
    const projection = Object.assign({}, summaryFields, { compilationType: 1, github: 1, lowercase: { $toLower: '$name' }});
    return this._collection.aggregate([
      queryFilter,
      { $project: projection },
      { $sort: { lowercase: 1 }},
      { $project: Object.assign({}, summaryFields, { compilationType: 1, github: 1 }) }
    ]).then(docs => docs.map(summary));
  }

  /**
   * Retrieves the patch with the specified patch ID.
   *
   * @param {string} _id
   * @return {Promise<Patch>}
   */
  getById(_id) {
    return this._getOne({ _id });
  }

  /**
   * Retrieves the patch with the specified SEO name.
   *
   * @param {string} seoName
   * @return {Promise<Patch>}
   */
  getBySeoName(seoName) {
    return this._getOne({ seoName });
  }

  /**
   * Returns whether the specified name has already been taken.
   *
   * A specific patch ID to ignore can be optionally specified.
   *
   * @param {string} name
   * @param {string} seoName
   * @param {?string} ignorePatchId
   * @return {Promise<boolean>}
   */
  patchNameTaken(name, seoName, ignorePatchId) {

    const nameRegexp = new RegExp('^' + escapeStringRegexp(name) + '$', 'i');
    const seoNameRegexp = new RegExp('^' + escapeStringRegexp(seoName) + '$', 'i');
    let query;
    if (ignorePatchId) {
      query = {
        $and: [
          { _id: { $ne: monk.id(ignorePatchId)}},
          { $or: [ { name: nameRegexp }, { seoName: seoNameRegexp }]},
        ]
      };
    } else {
      query = { $or: [ { name: nameRegexp }, { seoName: seoNameRegexp } ] };
    }
    return this._collection.findOne(query).then(doc => !!doc);
  }

  /**
   * Retrieves a single patch from the database.
   *
   * @private
   * @param {Object} query
   * @return {Promise<?Patch>}
   */
  _getOne(query) {
    return this._collection.findOne(query)
      .then(result => {
        if (!result) { // Patch not found
          return null;
        }
        const patch = new Patch();
        Object.assign(patch, result);
        return patch;
      });
  }

  /**
   * Creates a new patch.
   *
   * @param {Patch} patch
   * @return {Promise}
   */
  insert(patch) {
    return this._collection.insert(patch);
  }

  /**
   * Updates the specified patch.
   *
   * @param {string} _id
   * @param {Patch} patch
   * @return {Promise}
   */
  update(_id, patch) {
    return this._collection.update({ _id }, patch, { multi: false });
  }

  /**
   * Adds a new "star" to the specified patch (only one per user).
   *
   * @param {string} _id
   * @param {Object} star
   * @return {Promise}
   */
  addStar(_id, star) {
    if (!/^[a-f\d]{24}$/i.test(_id)) {
      return Promise.reject(new Error('Invalid patch ID.'));
    }
    if (typeof star !== 'object') {
      return Promise.reject(new Error('`star` must be an object.'));
    }
    if (!star.userId || typeof star.userId !== 'number') {
      return Promise.reject(new Error('`star` must contain a userId number.'));
    }
    if(!star.timeStamp || typeof star.timeStamp !== 'number'){
      return Promise.reject(new Error('`star` must contain a timeStamp.'));
    }
    const { userId, timeStamp } = star;
    return this._collection.update({ _id, 'starList.userId': {$ne : userId } }, { $addToSet: { starList: { userId, timeStamp } } }, { multi: false });
  }

  /**
   * Appends a source file's URL path to the patch's `github` list, with one `$addToSet`: at the end, so the main
   * file stays first, and only once. The list is bounded by `maxFiles`: the update matches only while the list has
   * fewer entries, or already holds the path.
   *
   * @param {string} _id
   * @param {string} urlPath - `/api/patch/<id>/files/<name>`
   * @param {number} maxFiles
   * @return {Promise<boolean>} whether the patch now lists the path (false: no such patch, or the list is full)
   */
  addFile(_id, urlPath, maxFiles) {
    if (!/^[a-f\d]{24}$/i.test(_id)) {
      return Promise.reject(new Error('Invalid patch ID.'));
    }
    if (typeof urlPath !== 'string' || !Number.isInteger(maxFiles) || maxFiles < 1) {
      return Promise.reject(new Error('addFile needs a URL path and a maximum.'));
    }
    const query = { _id, $or: [ { github: urlPath }, { [`github.${maxFiles - 1}`]: { $exists: false } } ] };
    return this._collection.update(query, { $addToSet: { github: urlPath } }, { multi: false })
      .then(result => !!result && result.n === 1);
  }

  /**
   * Removes a previously added "star" from the specified patch (only one per user).
   *
   * @param {string} _id
   * @param {Object} star
   * @return {Promise}
   */
  removeStar(_id, star) {
    if (!/^[a-f\d]{24}$/i.test(_id)) {
      return Promise.reject(new Error('Invalid patch ID.'));
    }
    if (typeof star !== 'object') {
      return Promise.reject(new Error('`star` must be an object.'));
    }
    if (!star.userId || typeof star.userId !== 'number') {
      return Promise.reject(new Error('`star` must contain a userId number.'));
    }
    const { userId } = star;
    return this._collection.update({ _id }, { $pull: { 'starList': { userId } } }, { multi: false });
  }

  /**
   * Increments the download count of the specified patch.
   *
   * @param {string} _id
   * @return {Promise}
   */
  incrementDownloadCount(_id) {
    return this._collection.update({ _id }, { $inc: { downloadCount: 1 }}, { multi: false });
  }

  /**
   * Published patches that share a tag with, or have the same author as, a patch (DEL16; the author is matched by `wordpressId`, or by name when the patch has no `wordpressId`), not the patch itself.
   * Unranked; `lib/related.js` ranks them. Private patches are never returned, whoever asks.
   *
   * @param {Object} patch - `_id`, `tags`, `author`
   * @param {Array<string>} tagVariants - the tags to match, in the spellings to look for
   * @return {Promise<Array<Object>>} summaries, with `tags` and `author.wordpressId`
   */
  findRelatedCandidates(patch, tagVariants) {
    const or = [];
    if (tagVariants.length) {
      or.push({ tags: { $in: tagVariants } });
    }
    if (patch.author && typeof patch.author.wordpressId === 'number') {
      or.push({ 'author.wordpressId': patch.author.wordpressId });
    } else if (patch.author && typeof patch.author.name === 'string' && patch.author.name.trim()) {
      // No WordPress ID (issue79): the same author name, exactly as stored.
      or.push({ 'author.name': patch.author.name });
    }
    if (!or.length) {
      return Promise.resolve([]);
    }
    return this._collection.find({ published: true, _id: { $ne: patch._id }, $or: or }, { fields: summaryFields });
  }

  /**
   * How many patches were forked from the patch (private forks included: it is a count, nothing else is shown).
   *
   * @param {string} _id
   * @return {Promise<number>}
   */
  countForks(_id) {
    return this._collection.find({ 'forkOf.id': String(_id) }, { fields: { _id: 1 } }).then(docs => docs.length);
  }

  /**
   * Deletes a patch.
   *
   * @param {string} _id
   * @return {Promise}
   */
  delete(_id) {
    return this._collection.remove({ _id });
  }
}

module.exports = PatchModel;
