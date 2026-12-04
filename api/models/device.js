'use strict';

const COLLECTION = 'devices';

/** The most devices one user can keep. */
const MAX_DEVICES_PER_USER = 20;

const isDuplicateKey = err => !!err && (err.code === 11000 || err.code === 11001);

/**
 * The devices a user has connected: { _id, userId, key, name, uid?, model?, firmware?, createdAt, lastConnectedAt }.
 *
 * `userId` is the string form of the user's `_id` (as in sessions). `key` is the stable identity of the
 * device for that user: `uid:<uid>` when the firmware reported a UID, else `port:<port name>`. A user has
 * at most one record per key.
 */
class DeviceModel {

  constructor(db) {
    this._collection = db.get(COLLECTION);
  }

  static ensureIndexes(db) {
    return db.get(COLLECTION).index({ userId: 1, key: 1 }, { unique: true });
  }

  /** The user's devices, most recently connected first. */
  async list(userId) {
    const docs = await this._collection.find({ userId });
    return docs.sort((a, b) => new Date(b.lastConnectedAt) - new Date(a.lastConnectedAt));
  }

  /**
   * Records a connection: updates the device with this key or adds it.
   *
   * @return {Promise<{ device: Object, created: boolean }>}
   * @throws {{ status: 409 }} when the user is at the cap and the device is new
   */
  async record(userId, fields) {
    const now = new Date();
    const key = fields.uid ? `uid:${fields.uid}` : `port:${fields.name}`;
    const set = Object.assign({}, fields, { lastConnectedAt: now });
    const existing = await this._collection.findOne({ userId, key });
    if (existing) {
      await this._collection.update({ _id: existing._id }, { $set: set });
      return { device: Object.assign({}, existing, set), created: false };
    }
    if (fields.uid) {
      // A device first recorded by port name, now known by UID: the same device.
      const byPort = await this._collection.findOne({ userId, key: `port:${fields.name}` });
      if (byPort) {
        await this._collection.update({ _id: byPort._id }, { $set: Object.assign({ key }, set) });
        return { device: Object.assign({}, byPort, set, { key }), created: false };
      }
    }
    if ((await this._collection.find({ userId })).length >= MAX_DEVICES_PER_USER) {
      throw { public: true, status: 409, message: `You can keep at most ${MAX_DEVICES_PER_USER} devices. Remove one first.` };
    }
    const doc = Object.assign({ userId, key, createdAt: now }, set);
    try {
      return { device: await this._collection.insert(doc), created: true };
    } catch (err) {
      if (isDuplicateKey(err)) { // two connects at once: the other one won
        return this.record(userId, fields);
      }
      throw err;
    }
  }

  /** Deletes one of the user's devices; returns true when there was one. */
  async remove(userId, _id) {
    const result = await this._collection.remove({ _id, userId });
    return !!(result && (result.n || result.deletedCount));
  }
}

module.exports = DeviceModel;
module.exports.MAX_DEVICES_PER_USER = MAX_DEVICES_PER_USER;
