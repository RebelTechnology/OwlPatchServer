'use strict';

const COLLECTION = 'compositions';

/** The most compositions one user can keep. */
const MAX_COMPOSITIONS_PER_USER = 100;

/**
 * Saved compositions: { _id, userId, name, descriptor, boxes, createdAt, updatedAt }.
 *
 * `built`, once the composition has been built: `{ patchId, seoName, builtAt }` of the patch that holds the build.
 * `userId` is the string form of the owner's `_id`. `descriptor` is the composition descriptor as validated by
 * lib/composition.js; `boxes` says which library patch each of its boxes is.
 */
class CompositionModel {

  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  static ensureIndexes(db) {
    return db.get(COLLECTION).index({ userId: 1 });
  }

  /** The user's compositions, most recently updated first. */
  async list(userId) {
    const docs = await this._collection.find({ userId });
    return docs.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  }

  /** One of the user's compositions, or null (also for another user's). */
  get(userId, _id) {
    return this._collection.findOne({ _id, userId });
  }

  /** @throws {{ status: 409 }} when the user is at the cap */
  async insert(userId, fields) {
    if ((await this._collection.find({ userId })).length >= MAX_COMPOSITIONS_PER_USER) {
      throw { public: true, status: 409, message: `You can keep at most ${MAX_COMPOSITIONS_PER_USER} compositions.` };
    }
    const now = new Date();
    return this._collection.insert(Object.assign({ userId, createdAt: now, updatedAt: now }, fields));
  }

  /** Replaces the fields of one of the user's compositions; returns the document, or null when there is none. */
  async update(userId, _id, fields) {
    const existing = await this.get(userId, _id);
    if (!existing) {
      return null;
    }
    const set = Object.assign({}, fields, { updatedAt: new Date() });
    await this._collection.update({ _id: existing._id }, { $set: set });
    return Object.assign({}, existing, set);
  }

  /** Records the library patch that holds the build of one of the user's compositions: `{ patchId, seoName }`. */
  setBuilt(userId, _id, built) {
    return this._collection.update({ _id, userId }, { $set: { built: Object.assign({ builtAt: new Date() }, built) } });
  }
}

module.exports = CompositionModel;
module.exports.MAX_COMPOSITIONS_PER_USER = MAX_COMPOSITIONS_PER_USER;
