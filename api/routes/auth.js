'use strict';

const router = require('express').Router();
const { generators } = require('openid-client');

const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const { getClient, loginFromClaims } = require('../lib/oidc');
const SessionStore = require('../models/session');
const UserModel = require('../models/user');
const { setSessionCookie, clearSessionCookie } = require('../middleware/session');

const LOGIN_COOKIE = 'opl_login';
const LOGIN_COOKIE_SECONDS = 600;

/**
 * `returnTo` must be a path on this site: one slash, then anything but another slash or a backslash
 * (browsers read `//host` and `/\host` as other sites), and no control characters. Anything else
 * becomes `/`.
 *
 * @param {*} value
 * @return {string}
 */
const safeReturnTo = value => {
  if (typeof value !== 'string' || value.length > 2048) {
    return '/';
  }
  if (!/^\/(?![/\\])[^\u0000-\u001f\u007f]*$/.test(value)) {
    return '/';
  }
  try {
    if (new URL(value, 'http://site.invalid').origin !== 'http://site.invalid') {
      return '/';
    }
  } catch (e) {
    return '/';
  }
  return value;
};

const loginCookieOptions = () => ({
  httpOnly: true,
  secure: config.session.cookieSecure,
  sameSite: 'lax', // sent on the top-level GET that brings the browser back from the provider
  path: '/',
  maxAge: LOGIN_COOKIE_SECONDS * 1000,
});

const clearLoginCookie = res => {
  const { maxAge, ...options } = loginCookieOptions(); // eslint-disable-line no-unused-vars
  res.clearCookie(LOGIN_COOKIE, options);
};

/** Where the browser goes when a login fails: the SPA's login page, with a reason. */
const failure = (res, reason) => {
  clearLoginCookie(res);
  return res.redirect(302, `/login?error=${reason}`);
};

/**
 * Starts a login with a provider (authorisation code flow with PKCE).
 *
 * GET /login?provider=<wordpress|google>&returnTo=<path>
 */
router.get('/login', (req, res) => {
  const name = req.query.provider;
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(config.oidc.providers, name)) {
    return errorResponse({ public: true, status: 400, message: 'Unknown provider.' }, res);
  }
  const settings = config.oidc.providers[name];
  const returnTo = safeReturnTo(req.query.returnTo);
  const codeVerifier = generators.codeVerifier();
  const nonce = generators.nonce();
  const sessions = new SessionStore(req.db);

  Promise.all([ getClient(name), sessions.createLoginState({ provider: name, nonce, codeVerifier, returnTo }) ])
    .then(([ client, state ]) => {
      const url = client.authorizationUrl({
        scope: settings.scope,
        state,
        nonce,
        code_challenge: generators.codeChallenge(codeVerifier),
        code_challenge_method: 'S256',
      });
      // The state also goes in a cookie, so that only the browser that started the login can finish it.
      res.cookie(LOGIN_COOKIE, state, loginCookieOptions());
      res.set('Cache-Control', 'no-store');
      return res.redirect(302, url);
    })
    .catch(error => {
      process.stderr.write(`login: could not start a login with ${name}: ${error && error.stack}\n`);
      return errorResponse({ public: true, status: 502, message: 'The login provider is not available.' }, res);
    });
});

/**
 * Finishes a login: checks the state, exchanges the code, finds or creates the user, starts the
 * session and sends the browser on to `returnTo`. A failure redirects to /login?error=<reason>.
 *
 * GET /login/callback
 */
router.get('/login/callback', (req, res) => {
  const state = req.query.state;
  const cookieState = req.cookies && req.cookies[LOGIN_COOKIE];
  res.set('Cache-Control', 'no-store');

  if (typeof state !== 'string' || !cookieState || cookieState !== state) {
    return failure(res, 'invalid_state');
  }
  const sessions = new SessionStore(req.db);
  const users = new UserModel(req.db);
  let saved;

  sessions.takeLoginState(state)
    .then(found => {
      saved = found;
      if (!saved) {
        throw Object.assign(new Error('Unknown or expired login state.'), { reason: 'invalid_state' });
      }
      if (typeof req.query.error === 'string') {
        throw Object.assign(new Error(`The provider refused the login: ${req.query.error}`), { reason: 'denied' });
      }
      return getClient(saved.provider);
    })
    .then(client => {
      const settings = config.oidc.providers[saved.provider];
      const params = client.callbackParams(req);
      return client.callback(settings.redirectUri, params, {
        state,
        nonce: saved.nonce,
        code_verifier: saved.codeVerifier,
        response_type: 'code',
      }).then(tokenSet => {
        const claims = tokenSet.claims();
        const wanted = settings.claims.wpUserId;
        if (wanted && claims[wanted] === undefined && tokenSet.access_token) {
          return client.userinfo(tokenSet.access_token).then(info => Object.assign({}, info, claims));
        }
        return claims;
      });
    })
    .then(claims => users.upsertFromLogin(loginFromClaims(saved.provider, claims)))
    .then(user => {
      // A new session id for every login; a session id from before it is dropped.
      const oldSid = req.cookies && req.cookies[config.session.cookieName];
      return sessions.destroy(oldSid).then(() => sessions.create(user._id));
    })
    .then(sid => {
      setSessionCookie(res, sid);
      clearLoginCookie(res);
      return res.redirect(302, safeReturnTo(saved.returnTo));
    })
    .catch(error => {
      process.stderr.write(`login: callback failed: ${error && error.stack}\n`);
      return failure(res, (error && error.reason) || 'failed');
    });
});

/**
 * Ends the session.
 *
 * POST /logout
 */
router.post('/logout', (req, res) => {
  const sid = req.cookies && req.cookies[config.session.cookieName];
  new SessionStore(req.db).destroy(sid)
    .then(() => {
      clearSessionCookie(res);
      return res.status(204).end();
    })
    .catch(error => errorResponse(error, res));
});

/**
 * The signed-in user (replaces WordPress's owl-get-current-user-info).
 *
 * GET /me
 */
router.get('/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!res.locals.authenticated) {
    return res.status(200).json({ loggedIn: false });
  }
  const { id, wpUserId, displayName, isAdmin, isEditor, profile } = res.locals.userInfo;
  return res.status(200).json(Object.assign({ loggedIn: true, id, wpUserId, displayName, isAdmin, isEditor }, profile));
});

module.exports = router;
module.exports.safeReturnTo = safeReturnTo;
