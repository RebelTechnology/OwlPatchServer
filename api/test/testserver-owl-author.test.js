// The test server's OWL author (issue112, test/preview/seed-owl-author.js): after the seeding step the author
// page's data (GET /authors) has every profile setting for OWL, and the avatar is served.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

const require = createRequire(import.meta.url);
const { OWL, applyProfile } = require('../../test/preview/seed-owl-author.js');
const SETTINGS = [ 'blurb', 'website', 'soundcloud', 'bandcamp', 'github', 'community' ];

let api;
beforeAll(async () => {
  api = await startApi();
  const owl = api.addUser('owl', { id: OWL.wpUserId, displayName: OWL.displayName });
  await api.collection.insert({ name: 'P', seoName: 'P', published: true, author: { wordpressId: OWL.wpUserId, name: 'OWL' } });
  await applyProfile((method, url, { json, form }) => api.request(method, url, { body: json, form, cookie: owl }));
});
afterAll(() => api.close());

describe('the OWL author of the test server', () => {
  it('has every profile setting and an avatar on the author list', async () => {
    const authors = (await api.request('GET', '/authors')).body.result;
    const owl = authors.find(a => a.name === 'OWL');
    expect(owl).toBeTruthy();
    for (const key of SETTINGS) {
      expect(owl[key], key).toBe(OWL.profile[key]);
    }
    expect(owl.avatarUrl).toMatch(/^\/api\/users\/4245\/avatar\?v=/);
  });

  it('serves the avatar from the repo image', async () => {
    const response = await fetch(`${api.base}/users/4245/avatar`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await response.arrayBuffer()).equals(fs.readFileSync(OWL.avatarFile))).toBe(true);
  });
});
