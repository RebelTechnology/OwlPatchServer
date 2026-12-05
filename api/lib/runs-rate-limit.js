'use strict';

// A per-user rate limit on POST /runs (issue34, docs/api.md "Device runs and stats"): at most `limit` requests per
// user in a fixed window that starts at the user's first request; the next one is refused with 429 and Retry-After
// until the window ends. Counts are kept in memory (one API process), so a restart resets them.

const config = require('./config');

/**
 * @param {Object}   options
 * @param {number}   options.limit          requests allowed per window and key (0 or less turns the limit off)
 * @param {number}   options.windowSeconds  length of the window
 * @param {Function} [options.now]          the clock, in milliseconds (a test replaces it)
 */
const createLimiter = ({ limit, windowSeconds, now = Date.now }) => {
  const windows = new Map(); // key -> { start, count }
  const limiter = {
    now,
    /** Counts a request by `key`. Returns { allowed, retryAfter } (retryAfter: whole seconds, when refused). */
    hit(key) {
      if (!(limit > 0)) {
        return { allowed: true, retryAfter: 0 };
      }
      const t = limiter.now();
      const windowMs = windowSeconds * 1000;
      if (windows.size > 10000) {
        windows.forEach((w, k) => t - w.start >= windowMs && windows.delete(k));
      }
      let w = windows.get(key);
      if (!w || t - w.start >= windowMs) {
        w = { start: t, count: 0 };
        windows.set(key, w);
      }
      if (w.count >= limit) {
        return { allowed: false, retryAfter: Math.max(1, Math.ceil((w.start + windowMs - t) / 1000)) };
      }
      w.count += 1;
      return { allowed: true, retryAfter: 0 };
    },
    reset() {
      windows.clear();
    },
  };
  return limiter;
};

const limiter = createLimiter(config.runs.rateLimit);

/** Express middleware, after `requireUser`: the key is the signed-in user's id. */
const runsRateLimit = (req, res, next) => {
  const { allowed, retryAfter } = limiter.hit(String(res.locals.userInfo.id));
  if (allowed) {
    return next();
  }
  res.set('Retry-After', String(retryAfter));
  return res.status(429).json({
    success: false,
    status: 429,
    message: 'Too many runs reported. Try again later.',
    retryAfter,
  });
};

module.exports = { createLimiter, limiter, runsRateLimit };
