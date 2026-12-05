'use strict';

/**
 * When the API last saw a request. The background builds (lib/background-builds.js) only run when nobody has
 * used the site for a while; "users are active" means a request was seen within the last N minutes.
 */
let lastSeen = 0;

/** Called for every request. */
const touch = (now = Date.now()) => {
  lastSeen = now;
};

/** Milliseconds since the last request, or Infinity when none has been seen since the API started. */
const idleMs = (now = Date.now()) => (lastSeen ? now - lastSeen : Infinity);

const middleware = (req, res, next) => {
  touch();
  next();
};

module.exports = { touch, idleMs, middleware };
