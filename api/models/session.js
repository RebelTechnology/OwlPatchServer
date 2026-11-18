'use strict';

const crypto = require('crypto');

const config = require('../lib/config');

const SESSIONS = 'sessions';
const LOGIN_STATES = 'loginstates';
const LOGIN_STATE_SECONDS = 600;
const TOUCH_AFTER_MS = 60 * 1000;

/**
 * Identifiers stored in Mongo are keyed hashes of what the browser holds, so a copy of
 * the database does not give out working sessions.
 */
const digest = value => crypto.createHmac('sha256', config.session.secret).update(String(value)).digest('hex');

const newToken = () => crypto.randomBytes(32).toString('base64url');

/**
 * Server-side sessions and the short-lived state of logins in progress.
 *
 * A session is { sidHash, userId, createdAt, lastSeen }; it is valid while `lastSeen` is within the
 * idle time. A Mongo TTL index on `lastSeen` removes expired ones.
 */
class SessionStore {

  constructor(db) {
    this._sessions = db.get(SESSIONS);
    this._states = db.get(LOGIN_STATES);
  }

  static ensureIndexes(db) {
    return Promise.all([
      db.get(SESSIONS).createIndex({ sidHash: 1 }, { unique: true }),
      db.get(SESSIONS).createIndex({ lastSeen: 1 }, { expireAfterSeconds: config.session.idleSeconds }),
      db.get(LOGIN_STATES).createIndex({ stateHash: 1 }, { unique: true }),
      db.get(LOGIN_STATES).createIndex({ createdAt: 1 }, { expireAfterSeconds: LOGIN_STATE_SECONDS }),
    ]);
  }

  /**
   * Starts a session for a user.
   *
   * @param {string} userId
   * @return {Promise<string>} the session id for the cookie
   */
  async create(userId) {
    const sid = newToken();
    const now = new Date();
    await this._sessions.insert({ sidHash: digest(sid), userId: String(userId), createdAt: now, lastSeen: now });
    return sid;
  }

  /**
   * Looks a session up. Returns `{ userId, refreshed }` or null when it does not exist or
   * has been idle too long. `refreshed` is true when the idle clock was reset (the caller then
   * re-sends the cookie so its lifetime moves too).
   */
  async get(sid) {
    if (typeof sid !== 'string' || !sid || sid.length > 200) {
      return null;
    }
    const sidHash = digest(sid);
    const session = await this._sessions.findOne({ sidHash });
    if (!session) {
      return null;
    }
    const idleMs = config.session.idleSeconds * 1000;
    const age = Date.now() - new Date(session.lastSeen).getTime();
    if (age > idleMs) {
      await this._sessions.remove({ sidHash });
      return null;
    }
    let refreshed = false;
    if (age > TOUCH_AFTER_MS) {
      await this._sessions.update({ sidHash }, { $set: { lastSeen: new Date() } });
      refreshed = true;
    }
    return { userId: session.userId, refreshed };
  }

  destroy(sid) {
    if (typeof sid !== 'string' || !sid) {
      return Promise.resolve();
    }
    return this._sessions.remove({ sidHash: digest(sid) });
  }

  /**
   * Stores the state of a login that has been started.
   *
   * @param {Object} data - { provider, nonce, codeVerifier, returnTo }
   * @return {Promise<string>} the `state` value
   */
  async createLoginState(data) {
    const state = newToken();
    await this._states.insert(Object.assign({}, data, { stateHash: digest(state), createdAt: new Date() }));
    return state;
  }

  /**
   * Returns and removes the login state, or null when it is unknown or older than ten minutes.
   */
  async takeLoginState(state) {
    if (typeof state !== 'string' || !state || state.length > 200) {
      return null;
    }
    const stateHash = digest(state);
    const doc = await this._states.findOne({ stateHash });
    if (!doc) {
      return null;
    }
    await this._states.remove({ stateHash });
    if (Date.now() - new Date(doc.createdAt).getTime() > LOGIN_STATE_SECONDS * 1000) {
      return null;
    }
    return doc;
  }
}

module.exports = SessionStore;
