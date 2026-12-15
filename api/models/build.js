'use strict';

const COLLECTION = 'builds';
const MAX_FAILURES = 5;

/**
 * Build records: one document per patch and platform,
 *
 *   { patchId, platform, build: { compiledAt, compilerImage, compilerCommit },
 *     failures: [ { failedAt, compilerImage, log } ] }      the last few failed attempts, oldest first
 *
 * `build` describes the build file now on disk (the last good build); a failed compile never touches it.
 * A patch with a build file and no record (everything built before the platforms existed) is read as an
 * OWL2 build with the old pinned image: lib/patch-build.js, `describeBuilds`.
 *
 * Kept apart from the patch document so that saving a patch (which replaces the document) cannot lose them.
 */
class BuildModel {

  /**
   * @param {Object} db
   */
  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  /** Creates the index: one record per patch and platform. */
  static ensureIndexes(db) {
    return db.get(COLLECTION).index({ patchId: 1, platform: 1 }, { unique: true });
  }

  /**
   * @param {string|Object} patchId
   * @return {Promise<Object>} the records by platform: { OWL2: {...}, OWL3: {...} } (only those that exist)
   */
  async getForPatch(patchId) {
    const docs = await this._collection.find({ patchId: String(patchId) });
    const byPlatform = {};
    (docs || []).forEach(doc => { byPlatform[doc.platform] = doc; });
    return byPlatform;
  }

  /**
   * Records a successful build, replacing the previous record of the platform (its failures stay).
   *
   * @param {string|Object} patchId
   * @param {string} platform
   * @param {{compiledAt: Date, compilerImage: string, compilerCommit: string}} build
   */
  async recordBuild(patchId, platform, build) {
    return this._save(patchId, platform, doc => Object.assign(doc, { build }));
  }

  /**
   * Records a failed attempt. The last good build's record is untouched.
   *
   * @param {string|Object} patchId
   * @param {string} platform
   * @param {{failedAt: Date, compilerImage: string, log: string}} failure
   */
  async recordFailure(patchId, platform, failure) {
    return this._save(patchId, platform, doc => {
      doc.failures = (doc.failures || []).concat([ failure ]).slice(-MAX_FAILURES);
      return doc;
    });
  }

  /** Forgets everything recorded for a patch (when it is deleted). */
  removeForPatch(patchId) {
    return this._collection.remove({ patchId: String(patchId) });
  }

  async _save(patchId, platform, change) {
    const key = { patchId: String(patchId), platform };
    const existing = await this._collection.findOne(key);
    if (!existing) {
      return this._collection.insert(change(Object.assign({}, key)));
    }
    const { _id, ...rest } = existing;
    return this._collection.update({ _id }, change(rest));
  }
}

module.exports = BuildModel;
