'use strict';

const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const SessionStore = require('../models/session');
const UserModel = require('../models/user');
const { publicProfile } = require('../lib/profile');

/**
 * Attributes of the session cookie. HttpOnly keeps it from scripts, SameSite=Lax keeps it off
 * cross-site sub-requests (and with the X-Requested-With guard below, off cross-site forms),
 * Secure keeps it off plain http.
 */
const cookieOptions = () => ({
  httpOnly: true,
  secure: config.session.cookieSecure,
  sameSite: 'lax',
  path: '/',
  maxAge: config.session.idleSeconds * 1000,
});

const setSessionCookie = (res, sid) => res.cookie(config.session.cookieName, sid, cookieOptions());

const clearSessionCookie = res => {
  const { maxAge, ...options } = cookieOptions(); // eslint-disable-line no-unused-vars
  res.clearCookie(config.session.cookieName, options);
};

/**
 * Loads the session named by the cookie. Sets:
 * - `res.locals.authenticated` (boolean);
 * - `res.locals.userInfo` = { id, wpUserId, displayName, isAdmin, isEditor }, from the `users` collection
 *   (so a change of the admin flag or name applies to the next request, not the next login).
 * An unknown, expired or orphaned session is anonymous; its cookie is cleared.
 */
const loadSession = (req, res, next) => {
  res.locals.authenticated = false;
  const sid = req.cookies && req.cookies[config.session.cookieName];
  if (!sid) {
    return next();
  }
  const sessions = new SessionStore(req.db);
  sessions.get(sid)
    .then(session => session && new UserModel(req.db).getById(session.userId).then(user => ({ session, user })))
    .then(found => {
      if (!found || !found.user) {
        clearSessionCookie(res);
        return;
      }
      res.locals.authenticated = true;
      res.locals.userInfo = {
        id: String(found.user._id),
        wpUserId: found.user.wpUserId,
        displayName: found.user.displayName,
        isAdmin: !!found.user.isAdmin,
        isEditor: !!found.user.isEditor,
        profile: publicProfile(found.user),
      };
      if (found.session.refreshed) {
        setSessionCookie(res, sid);
      }
    })
    .then(() => next(), error => errorResponse(error, res));
};

/**
 * CSRF guard: a request that changes state (anything but GET, HEAD and OPTIONS) must carry the
 * header `X-Requested-With`, any non-empty value. A cross-site page cannot add a custom header
 * without a CORS preflight, which this API does not grant credentials for.
 */
const requireRequestedWith = (req, res, next) => {
  if ([ 'GET', 'HEAD', 'OPTIONS' ].includes(req.method) || req.get('X-Requested-With')) {
    return next();
  }
  return errorResponse({ public: true, status: 403, message: 'Missing X-Requested-With header.' }, res);
};

/**
 * Route guard: `401` unless a user is signed in. `message` is the 401 text.
 */
const requireUser = message => (req, res, next) => {
  if (!res.locals.authenticated) {
    return errorResponse({ message, status: 401, public: true }, res);
  }
  next();
};

module.exports = {
  loadSession,
  requireRequestedWith,
  requireUser,
  setSessionCookie,
  clearSessionCookie,
};
