'use strict';

const COLLECTION = 'counters';

const isDuplicateKey = err => !!err && (err.code === 11000 || err.code === 11001);

/** The UTC day of a date, `YYYY-MM-DD`. */
const dayOf = (date = new Date()) => date.toISOString().slice(0, 10);

/**
 * Counters of what the site is used for, one document per day and patch:
 *
 *   { key: '<day>|<patchId>', day, patchId, loads, stores }
 *
 * `loads` counts the builds served for the patch; `stores` the times the patch was created or edited.
 * Days are UTC. Nothing here is public: it is read by the admin `GET /stats`.
 */
class CounterModel {

  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  static ensureIndexes(db) {
    return Promise.all([
      db.get(COLLECTION).index({ key: 1 }, { unique: true }),
      db.get(COLLECTION).index({ day: 1 }),
    ]);
  }

  /**
   * Adds one to a counter of a patch for today.
   *
   * @param {string|Object} patchId
   * @param {'loads'|'stores'} kind
   */
  async increment(patchId, kind, date = new Date()) {
    const day = dayOf(date);
    const key = `${day}|${patchId}`;
    const result = await this._collection.update({ key }, { $inc: { [kind]: 1 } });
    if (result && result.n) {
      return;
    }
    const doc = { key, day, patchId: String(patchId), loads: 0, stores: 0 };
    doc[kind] = 1;
    try {
      await this._collection.insert(doc);
    } catch (err) {
      if (!isDuplicateKey(err)) {
        throw err;
      }
      await this._collection.update({ key }, { $inc: { [kind]: 1 } }); // another request created it first
    }
  }

  /** The counters of the days from `from` to `to` (inclusive, `YYYY-MM-DD`). */
  between(from, to) {
    return this._collection.find({ day: { $gte: from, $lte: to } });
  }
}

module.exports = CounterModel;
module.exports.dayOf = dayOf;
