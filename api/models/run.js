'use strict';

const COLLECTION = 'runs';

/**
 * Device runs: a signed-in user's report that a patch works or fails on their device. Every run is kept;
 * none is ever overwritten or deleted by the API.
 *
 *   { patchId, userId, platform, compilerImage, compilerCommit, buildCompiledAt, device, firmware?, cpu?, mem?,
 *     result, note?, at }
 *
 * The compiler fields come from the build record of the patch and platform, not from the client.
 */
class RunModel {

  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  static ensureIndexes(db) {
    return db.get(COLLECTION).index({ patchId: 1 });
  }

  insert(run) {
    return this._collection.insert(run);
  }

  /** The runs of a patch, oldest first. */
  async forPatch(patchId) {
    const docs = await this._collection.find({ patchId: String(patchId) });
    return docs.sort((a, b) => new Date(a.at) - new Date(b.at));
  }

  /** Every run, oldest first. */
  async all() {
    const docs = await this._collection.find({});
    return docs.sort((a, b) => new Date(a.at) - new Date(b.at));
  }
}

module.exports = RunModel;
