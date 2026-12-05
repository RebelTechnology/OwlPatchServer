'use strict';

const config = require('../lib/config');

const COLLECTION = 'users';

const isDuplicateKey = err => !!err && (err.code === 11000 || err.code === 11001);

/**
 * Users: { _id, wpUserId, displayName, isAdmin, identities: [{ provider, subject }], createdAt }.
 *
 * `wpUserId` is what `author.wordpressId` and `starList.userId` hold. Existing WordPress users
 * keep their WordPress id; users who first sign in with another provider get a fresh one.
 */
class UserModel {

  /**
   * @param {Object} db
   */
  constructor(db) {
    this._db = db;
    this._collection = db.get(COLLECTION);
  }

  /**
   * Creates the indexes. `wpUserId` must be unique: allocation relies on it.
   *
   * @return {Promise}
   */
  static ensureIndexes(db) {
    const users = db.get(COLLECTION);
    return Promise.all([
      users.index({ wpUserId: 1 }, { unique: true }),
      users.index({ 'identities.provider': 1, 'identities.subject': 1 }),
    ]);
  }

  getById(_id) {
    return this._collection.findOne({ _id });
  }

  /** Applies a `$set`/`$unset` of profile fields (blurb, website, soundcloud, bandcamp, github, community, avatar) to a user. */
  updateProfile(wpUserId, update) {
    return this._collection.update({ wpUserId }, update);
  }

  getByWpUserId(wpUserId) {
    return this._collection.findOne({ wpUserId });
  }

  getByIdentity(provider, subject) {
    return this._collection.findOne({ identities: { $elemMatch: { provider, subject } } });
  }

  /**
   * Returns a map of wpUserId to user for the given ids.
   *
   * @param {Array<number>} wpUserIds
   * @return {Promise<Map<number,Object>>}
   */
  getByWpUserIds(wpUserIds) {
    if (!wpUserIds.length) {
      return Promise.resolve(new Map());
    }
    return this._collection.find({ wpUserId: { $in: wpUserIds } })
      .then(users => new Map(users.map(user => [ user.wpUserId, user ])));
  }

  /**
   * The largest wpUserId in use anywhere: users, patch authors and stars.
   * Patches are looked at too, so that a database that has patches but not
   * yet all of its users (before the migration) does not hand out an id that
   * already means somebody else.
   *
   * @return {Promise<number>}
   */
  maxWpUserId() {
    const patches = this._db.get(config.mongo.collection);
    return Promise.all([
      this._collection.find({}, { fields: { wpUserId: 1 } }),
      patches.find({}, { fields: { 'author.wordpressId': 1, starList: 1 } }),
    ]).then(([ users, docs ]) => {
      let max = 0;
      const see = value => {
        if (Number.isInteger(value) && value > max) {
          max = value;
        }
      };
      users.forEach(user => see(user.wpUserId));
      docs.forEach(doc => {
        see(doc.author && doc.author.wordpressId);
        (doc.starList || []).forEach(star => see(star && star.userId));
      });
      return max;
    });
  }

  /**
   * Finds the user for a login, or creates one; updates the display name and the admin flag from
   * the provider's claims, and records the identity.
   *
   * - `wpUserId` given (WordPress provider): matches the user with that wpUserId (the migrated
   *   user), else creates one with it.
   * - otherwise: matches the user with this (provider, subject), else creates one with a new
   *   wpUserId above the current maximum.
   *
   * @param {Object} login - { provider, subject, wpUserId?, displayName, isAdmin }
   * @return {Promise<Object>} the user
   */
  async upsertFromLogin(login) {
    const { provider, subject } = login;
    let user;
    if (login.wpUserId !== undefined) {
      user = await this.getByWpUserId(login.wpUserId);
      // A user that exists only through another provider (a Google user whose allocated id the
      // WordPress site has since reached) or through another WordPress account is somebody else.
      const own = user && (user.identities || []).every(i => i.provider === provider && i.subject === subject);
      const unclaimed = user && (user.identities || []).length === 0;
      if (user && !own && !unclaimed) {
        throw new Error(`wpUserId ${login.wpUserId} belongs to another account.`);
      }
    }
    if (!user) {
      user = await this.getByIdentity(provider, subject);
    }
    if (user) {
      const identities = (user.identities || []).slice();
      if (!identities.some(i => i.provider === provider && i.subject === subject)) {
        identities.push({ provider, subject });
      }
      const set = { identities, isAdmin: !!login.isAdmin };
      if (login.displayName) {
        set.displayName = login.displayName;
      }
      await this._collection.update({ _id: user._id }, { $set: set });
      return Object.assign({}, user, set);
    }
    return this._create(login);
  }

  async _create(login) {
    const { provider, subject } = login;
    for (let attempt = 0; attempt < 5; attempt++) {
      const wpUserId = login.wpUserId !== undefined ? login.wpUserId : (await this.maxWpUserId()) + 1;
      const doc = {
        wpUserId,
        displayName: login.displayName || `User ${wpUserId}`,
        isAdmin: !!login.isAdmin,
        identities: [ { provider, subject } ],
        createdAt: new Date(),
      };
      try {
        return await this._collection.insert(doc);
      } catch (err) {
        if (!isDuplicateKey(err)) {
          throw err;
        }
        // Somebody else took the id (or created this WordPress user) at the same time.
        if (login.wpUserId !== undefined) {
          const existing = await this.getByWpUserId(login.wpUserId);
          if (existing) {
            return this.upsertFromLogin(login);
          }
        }
      }
    }
    throw new Error('Could not allocate a user id.');
  }
}

module.exports = UserModel;
