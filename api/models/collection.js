'use strict';

const COLLECTION = 'collections';

const isDuplicateKey = err => !!err && (err.code === 11000 || err.code === 11001);

/**
 * Collections: { _id, slug, title, narrative, cover, patches: [name], author: { wordpressId }, published,
 * createdAt, updatedAt } (see lib/collections.js and docs/api.md).
 */
class CollectionModel {

  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  static ensureIndexes(db) {
    return db.get(COLLECTION).index({ slug: 1 }, { unique: true });
  }

  /** All collections, newest first; only the published ones unless `includeDrafts`. */
  list(includeDrafts) {
    return this._collection.find(includeDrafts ? {} : { published: true })
      .then(docs => docs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
  }

  getBySlug(slug) {
    return this._collection.findOne({ slug });
  }

  /** @throws a public 400 on a slug that is taken */
  async insert(doc) {
    try {
      return await this._collection.insert(doc);
    } catch (err) {
      if (isDuplicateKey(err)) {
        throw { public: true, status: 400, type: 'not_valid', field: 'slug', message: 'Slug already taken.' };
      }
      throw err;
    }
  }

  update(slug, set) {
    return this._collection.update({ slug }, { $set: set });
  }

  remove(slug) {
    return this._collection.remove({ slug });
  }
}

module.exports = CollectionModel;
