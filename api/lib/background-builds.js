'use strict';

const fs = require('fs');

const config = require('./config');
const patchBuild = require('./patch-build');
const interactiveQueue = require('./build-queue');
const activity = require('./activity');
const BuildModel = require('../models/build');

/**
 * The background queue (off unless BACKGROUND_BUILDS is on): builds the OWL3 builds that are missing, a patch at a
 * time, while the site is quiet. It never rebuilds a build that exists, so a new compiler image does not cause a
 * library-wide recompile; only patches with no OWL3 build are picked.
 *
 * A build starts only when all of these hold (checked before each compile):
 * - it is inside the window (BACKGROUND_BUILD_WINDOW, "HH:MM-HH:MM" UTC, may run past midnight);
 * - fewer than BACKGROUND_BUILD_PER_NIGHT compiles have started in this window (the count is kept in the
 *   `buildqueue` collection, so a restart does not reset it);
 * - no request was seen in the last BACKGROUND_BUILD_IDLE_MINUTES (lib/activity.js);
 * - no on-demand build is queued, compiling or waiting (lib/build-queue.js): interactive compiles come first.
 * A compiler that answers busy or unavailable stops the run until the next tick; it is not a failure.
 *
 * Order: the most popular patch first. Popularity = downloadCount + 5 x the number of stars; ties go to the newer
 * patch. Only published patches with sources are considered. A patch whose OWL3 compile failed is left alone for
 * BACKGROUND_BUILD_RETRY_DAYS (and for the rest of this process's life), as is a Heavy patch (no OWL3 build exists).
 */

const STAR_WEIGHT = 5;
const STATE_COLLECTION = 'buildqueue';
const PLATFORM = 'OWL3';

const popularity = patch => (Number(patch.downloadCount) || 0) + STAR_WEIGHT * (Array.isArray(patch.starList) ? patch.starList.length : 0);

/** Minutes since midnight UTC. */
const minuteOf = date => date.getUTCHours() * 60 + date.getUTCMinutes();

const inWindow = (date, { start, end }) => {
  const minute = minuteOf(date);
  if (start === end) {
    return false;
  }
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
};

/** The day (UTC, YYYY-MM-DD) on which the window the date is in began; the cap counts per such "night". */
const nightOf = (date, { start, end }) => {
  const day = new Date(date.getTime());
  if (start > end && minuteOf(date) < end) {
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return day.toISOString().slice(0, 10);
};

const createBackground = ({
  db,
  build = patchBuild.build,
  queue = interactiveQueue,
  idleMs = activity.idleMs,
  settings = () => config.buildQueue.background,
  now = () => new Date(),
  hasBuild = patch => fs.existsSync(patchBuild.sysexFile(patch, PLATFORM)),
  patches = () => db.get(config.mongo.collection).find({ published: true }),
} = {}) => {
  const builds = new BuildModel(db);
  const skipped = new Set();
  let ticking = false;

  const counter = () => db.get(STATE_COLLECTION);

  const startedTonight = async night => {
    const doc = await counter().findOne({ kind: 'background' });
    return doc && doc.night === night ? doc.started : 0;
  };
  const setStarted = async (night, started) => {
    const doc = await counter().findOne({ kind: 'background' });
    if (doc) {
      await counter().update({ _id: doc._id }, { kind: 'background', night, started });
    } else {
      await counter().insert({ kind: 'background', night, started });
    }
  };

  /** The next patch to build, or null. */
  const nextCandidate = async () => {
    const cfg = settings();
    const all = (await patches()) || [];
    const sorted = all
      .filter(patch => patch.seoName && Array.isArray(patch.github) && patch.github.length &&
        String(patch.compilationType || '').toLowerCase() !== 'heavy' && !skipped.has(String(patch._id)))
      .sort((a, b) => popularity(b) - popularity(a) || (b.creationTimeUtc || 0) - (a.creationTimeUtc || 0) ||
        String(a.seoName).localeCompare(String(b.seoName)));
    for (const patch of sorted) {
      if (hasBuild(patch)) {
        continue;
      }
      const record = (await builds.getForPatch(patch._id))[PLATFORM] || {};
      const failures = record.failures || [];
      const latest = failures[failures.length - 1];
      if (latest && now().getTime() - new Date(latest.failedAt).getTime() < cfg.retryDays * 86400 * 1000) {
        continue;
      }
      return patch;
    }
    return null;
  };

  /**
   * Builds what the conditions allow, one compile at a time. Resolves to why it stopped: `disabled`,
   * `outside-window`, `users-active`, `interactive-busy`, `cap-reached`, `nothing-to-build` or `compiler-busy`;
   * `started` counts the compiles it began.
   */
  const tick = async () => {
    if (ticking) {
      return { reason: 'running', started: 0 };
    }
    ticking = true;
    let started = 0;
    try {
      for (;;) {
        const cfg = settings();
        const at = now();
        if (!cfg.enabled) {
          return { reason: 'disabled', started };
        }
        if (!inWindow(at, cfg.window)) {
          return { reason: 'outside-window', started };
        }
        if (queue.busy()) {
          return { reason: 'interactive-busy', started };
        }
        if (idleMs(at.getTime()) < cfg.idleMinutes * 60 * 1000) {
          return { reason: 'users-active', started };
        }
        const night = nightOf(at, cfg.window);
        const count = await startedTonight(night);
        if (count >= cfg.perNight) {
          return { reason: 'cap-reached', started };
        }
        const patch = await nextCandidate();
        if (!patch) {
          return { reason: 'nothing-to-build', started };
        }
        await setStarted(night, count + 1);
        try {
          const result = await build(patch, 'sysex', { platform: PLATFORM, builds });
          started++;
          if (!result.success) {
            skipped.add(String(patch._id));
          }
        } catch (error) {
          if (error && [ 502, 503, 504 ].includes(error.status)) {
            await setStarted(night, count); // it did not run: not counted; try again at the next tick
            return { reason: 'compiler-busy', started };
          }
          skipped.add(String(patch._id));
          process.stderr.write(`background build of ${patch._id} failed: ${error && error.message}\n`);
          started++;
        }
      }
    } finally {
      ticking = false;
    }
  };

  /** Runs `tick` every `tickSeconds`. Returns a function that stops it. */
  const start = () => {
    const timer = setInterval(() => tick().catch(e => process.stderr.write(`background builds: ${e && e.message}\n`)),
      settings().tickSeconds * 1000);
    timer.unref();
    return () => clearInterval(timer);
  };

  return { tick, start, nextCandidate };
};

module.exports = { createBackground, popularity, inWindow, nightOf, STAR_WEIGHT };
