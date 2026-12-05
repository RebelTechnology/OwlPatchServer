'use strict';

const config = require('./config');
const patchBuild = require('./patch-build');

/**
 * The queue of on-demand builds: a signed-in user asks for a patch's OWL3 build and there is none
 * (`GET /builds/:id?platform=OWL3`); the compile is queued and the request answered 202 with the job's state,
 * which the client polls (`GET /builds/:id/status`, or the same download URL again).
 *
 * - One job per patch and platform: a second request while it is queued, compiling or waiting joins it.
 * - At most `concurrency` of these compile at once; the rest are `queued`.
 * - A compiler that is busy (503) or unavailable (502, 504) is not a failure: the job is `waiting` and tried
 *   again after `retrySeconds`, up to `maxAttempts` attempts, then it fails.
 * - A failed job is remembered for `failureCooldownSeconds`; asking again in that time shows the failure and does
 *   not compile again. A failed compile never replaces the last good build (lib/patch-build.js).
 * - `busy()` is true while any job is queued, compiling or waiting: the background builds
 *   (lib/background-builds.js) start nothing then, so interactive compiles always come first.
 *
 * Job states: `queued`, `compiling`, `waiting` (compiler busy, will retry), `done`, `failed`.
 * Jobs live in memory; a restart forgets them (the client simply asks again).
 */

const ACTIVE = [ 'queued', 'compiling', 'waiting' ];
const MAX_MESSAGE = 2000;

const createQueue = ({ build = patchBuild.build, settings = () => config.buildQueue.interactive, now = () => Date.now() } = {}) => {
  const jobs = new Map();
  let running = 0;

  const keyOf = (patchId, platform) => `${patchId}:${platform}`;
  const view = job => {
    const out = { platform: job.platform, state: job.state, attempts: job.attempts, queuedAt: job.queuedAt };
    if (job.state === 'waiting') {
      out.retryAt = job.retryAt;
    }
    if (job.message) {
      out.message = job.message;
    }
    if (job.state === 'failed') {
      out.failedAt = job.finishedAt;
    }
    return out;
  };

  const pump = () => {
    for (const job of jobs.values()) {
      if (running >= settings().concurrency) {
        return;
      }
      if (job.state === 'queued' && !job.started) {
        job.started = true;
        run(job); // eslint-disable-line no-use-before-define
      }
    }
  };

  const finish = (job, state, message) => {
    job.state = state;
    job.message = message || '';
    job.finishedAt = new Date(now()).toISOString();
  };

  const run = async job => {
    running++;
    job.state = 'compiling';
    job.attempts++;
    try {
      const result = await build(job.patch, 'sysex', { platform: job.platform, builds: job.builds });
      if (result.success) {
        finish(job, 'done');
      } else {
        finish(job, 'failed', String(result.stderr || result.message || '').slice(-MAX_MESSAGE));
      }
    } catch (error) {
      if (error && [ 502, 503, 504 ].includes(error.status) && job.attempts < settings().maxAttempts) {
        const asked = parseInt(error.retryAfter, 10);
        const seconds = Math.max(settings().retrySeconds, Number.isNaN(asked) ? 0 : asked);
        job.state = 'waiting';
        job.message = error.message;
        job.retryAt = new Date(now() + seconds * 1000).toISOString();
        job.started = false;
        const timer = setTimeout(() => {
          if (job.state === 'waiting') {
            job.state = 'queued';
            pump();
          }
        }, seconds * 1000);
        timer.unref();
      } else {
        finish(job, 'failed', (error && error.public && error.message) || 'The build could not be started.');
      }
    } finally {
      running--;
      job.started = job.state === 'waiting' ? false : true;
      pump();
    }
  };

  /**
   * Queues a build, or joins the one in progress. Returns the job's state (`view`).
   *
   * @param {Object} patch
   * @param {string} platform
   * @param {BuildModel} builds - records the outcome
   */
  const request = (patch, platform, builds) => {
    const key = keyOf(patch._id, platform);
    const existing = jobs.get(key);
    if (existing) {
      const cooling = existing.state === 'failed' &&
        now() - Date.parse(existing.finishedAt) < settings().failureCooldownSeconds * 1000;
      if (ACTIVE.includes(existing.state) || cooling) {
        return view(existing);
      }
    }
    const job = { patch, platform, builds, state: 'queued', attempts: 0, started: false, message: '', queuedAt: new Date(now()).toISOString() };
    jobs.set(key, job);
    pump();
    return view(job);
  };

  /** The state of the job for a patch and platform, or null when there is none (or an old one is gone). */
  const status = (patchId, platform) => {
    const job = jobs.get(keyOf(patchId, platform));
    return job ? view(job) : null;
  };

  /** True while an on-demand build is queued, compiling or waiting to retry. */
  const busy = () => [ ...jobs.values() ].some(job => ACTIVE.includes(job.state));

  /** Forgets finished jobs older than the failure cooldown (a done job is not needed: the file is there). */
  const sweep = () => {
    for (const [ key, job ] of jobs) {
      if (!ACTIVE.includes(job.state) && now() - Date.parse(job.finishedAt) >= settings().failureCooldownSeconds * 1000) {
        jobs.delete(key);
      }
    }
  };

  return { request, status, busy, sweep };
};

module.exports = createQueue();
module.exports.createQueue = createQueue;
