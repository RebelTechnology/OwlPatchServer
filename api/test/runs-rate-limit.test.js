// Per-user rate limit on POST /runs (issue34): the limiter on its own, then through the route with a controllable clock.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { patchFixture, startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const LIMIT = 3;
const WINDOW = 600;

// The module reads the config, which needs the environment startApi sets up, so the API starts first.
let api;
beforeAll(async () => {
  api = await startApi({ env: { RUNS_RATE_LIMIT: String(LIMIT), RUNS_RATE_WINDOW_SECONDS: String(WINDOW) } });
});
afterAll(() => api.close());

describe('createLimiter', () => {
  let clock;
  let limiter;
  beforeEach(() => {
    const { createLimiter } = require('../lib/runs-rate-limit');
    clock = 1000000;
    limiter = createLimiter({ limit: LIMIT, windowSeconds: WINDOW, now: () => clock });
  });

  it('allows up to the limit, then refuses with the seconds left', () => {
    for (let i = 0; i < LIMIT; i++) {
      expect(limiter.hit('a').allowed).toBe(true);
    }
    clock += 100 * 1000;
    expect(limiter.hit('a')).toEqual({ allowed: false, retryAfter: 500 });
  });

  it('keeps users apart', () => {
    for (let i = 0; i < LIMIT + 1; i++) {
      limiter.hit('a');
    }
    expect(limiter.hit('a').allowed).toBe(false);
    expect(limiter.hit('b').allowed).toBe(true);
  });

  it('starts a new window when the old one ends', () => {
    for (let i = 0; i < LIMIT; i++) {
      limiter.hit('a');
    }
    clock += WINDOW * 1000 - 1;
    expect(limiter.hit('a').allowed).toBe(false);
    clock += 1;
    expect(limiter.hit('a').allowed).toBe(true);
  });

  it('is off when the limit is 0', () => {
    const { createLimiter } = require('../lib/runs-rate-limit');
    const off = createLimiter({ limit: 0, windowSeconds: WINDOW });
    for (let i = 0; i < 100; i++) {
      expect(off.hit('a').allowed).toBe(true);
    }
  });
});

describe('POST /runs rate limit', () => {
  let alice;
  let bob;
  let id;
  let clock;
  let limiter;

  const report = cookie => api.request('POST', '/runs', { cookie, body: { patchId: id, platform: 'OWL2', device: 'OWL-MIDI-1', result: 'works' } });

  beforeAll(async () => {
    alice = api.addUser('alice', { id: 7 });
    bob = api.addUser('bob', { id: 8 });
    ({ limiter } = require('../lib/runs-rate-limit'));
  });
  beforeEach(async () => {
    limiter.reset();
    clock = Date.now();
    limiter.now = () => clock;
    for (const name of [ 'runs', 'builds' ]) {
      await api.db.get(name).remove({});
    }
    await api.collection.remove({});
    const doc = await api.collection.insert(patchFixture({ name: 'Gain', seoName: 'Gain', author: { wordpressId: 7 } }));
    id = String(doc._id);
    fs.writeFileSync(path.join(api.dirs.sysex, 'Gain.syx'), 'SYSEX');
    await api.db.get('builds').insert({ patchId: id, platform: 'OWL2', build: { compiledAt: new Date('2026-01-01T00:00:00Z') } });
  });

  it('takes the limit and window from the environment', () => {
    expect(require('../lib/config').runs.rateLimit).toEqual({ limit: LIMIT, windowSeconds: WINDOW });
  });

  it('accepts requests under and at the limit', async () => {
    for (let i = 0; i < LIMIT; i++) {
      expect((await report(alice)).status).toBe(201);
    }
    expect(await api.db.get('runs').find({})).toHaveLength(LIMIT);
  });

  it('refuses above the limit with 429 and Retry-After, and stores nothing', async () => {
    for (let i = 0; i < LIMIT; i++) {
      await report(alice);
    }
    clock += 60 * 1000;
    const { status, headers, body } = await report(alice);
    expect(status).toBe(429);
    expect(headers.get('retry-after')).toBe(String(WINDOW - 60));
    expect(body).toMatchObject({ success: false, status: 429, retryAfter: WINDOW - 60 });
    expect(await api.db.get('runs').find({})).toHaveLength(LIMIT);
  });

  it('does not affect other users', async () => {
    for (let i = 0; i < LIMIT + 1; i++) {
      await report(alice);
    }
    expect((await report(alice)).status).toBe(429);
    expect((await report(bob)).status).toBe(201);
  });

  it('accepts again after the window', async () => {
    for (let i = 0; i < LIMIT + 1; i++) {
      await report(alice);
    }
    clock += WINDOW * 1000;
    expect((await report(alice)).status).toBe(201);
  });

  it('does not count signed-out requests', async () => {
    expect((await report(null)).status).toBe(401);
    for (let i = 0; i < LIMIT; i++) {
      expect((await report(alice)).status).toBe(201);
    }
  });
});
