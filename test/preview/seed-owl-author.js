'use strict';
// The test server's OWL author (issue112): one author, "OWL" (WordPress user 4245), with every profile setting
// filled in (blurb, avatar, website, SoundCloud, Bandcamp, GitHub, community username), so the author page at
// /patches/authors/OWL shows every field. Placeholder values only; the avatar is a PNG from the repo
// (spa/public/site/apple-touch-icon.png). Nothing is fetched. 4245 is reserved like 4242 to 4244 (seed-real.js).
//
//   API_URL=... MONGO_URL=... SESSION_SECRET=... API_DIR=... node test/preview/seed-owl-author.js [patches.json]
//
// Run by test/testserver-serve.sh after the fixtures and the real patches are loaded. It creates the user and a
// session in Mongo, sets the profile through the API (PUT /users/4245/profile, POST /users/4245/avatar, so the
// API's own validation applies), gives the user the patches whose author is the name "OWL" with no WordPress id
// (the real library's), and the maximilian fixture (patches.json from seed-and-build.js) so the page always has
// a patch. `applyProfile` is also used by api/test/testserver-owl-author.test.js.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const OWL = {
  wpUserId: 4245,
  displayName: 'OWL',
  profile: {
    blurb: 'Placeholder blurb for the OWL author of the test server. It makes patches for the OWL family of devices.',
    website: 'https://owl.example.com/',
    soundcloud: 'https://soundcloud.com/owl-example',
    bandcamp: 'https://owl-example.bandcamp.com/',
    github: 'https://github.com/owl-example',
    community: 'owl-example',
  },
  avatarFile: path.join(__dirname, '..', '..', 'spa', 'public', 'site', 'apple-touch-icon.png'),
};

/**
 * Sets the OWL profile through the API.
 *
 * @param {function(string, string, Object): Promise<{status: number, body: *}>} request - (method, url, { json, form }),
 *   url relative to the API root, signed in as user 4245
 * @return {Promise<Object>} the profile the API answers with
 */
const applyProfile = async request => {
  const put = await request('PUT', `/users/${OWL.wpUserId}/profile`, { json: OWL.profile });
  if (put.status !== 200) {
    throw new Error(`PUT profile: HTTP ${put.status} ${JSON.stringify(put.body)}`);
  }
  const form = new FormData();
  form.append('avatar', new Blob([ fs.readFileSync(OWL.avatarFile) ], { type: 'image/png' }), 'owl.png');
  const post = await request('POST', `/users/${OWL.wpUserId}/avatar`, { form });
  if (post.status !== 200) {
    throw new Error(`POST avatar: HTTP ${post.status} ${JSON.stringify(post.body)}`);
  }
  return post.body.result;
};

const env = name => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
};

const main = async () => {
  const api = env('API_URL');
  const secret = env('SESSION_SECRET');
  const { MongoClient, ObjectId } = require(require.resolve('mongodb', { paths: [ env('API_DIR') ] }));
  const db = await MongoClient.connect(env('MONGO_URL'));
  const now = new Date();
  const sid = crypto.randomBytes(24).toString('base64url');
  const sidHash = crypto.createHmac('sha256', secret).update(sid).digest('hex');
  try {
    await db.collection('users').deleteMany({ wpUserId: OWL.wpUserId });
    const { insertedId } = await db.collection('users').insertOne({
      wpUserId: OWL.wpUserId, displayName: OWL.displayName, isAdmin: false, identities: [], createdAt: now,
    });
    await db.collection('sessions').insertOne({ sidHash, userId: String(insertedId), createdAt: now, lastSeen: now });

    const request = async (method, url, { json, form } = {}) => {
      const headers = { Cookie: `opl_session=${sid}`, 'X-Requested-With': 'XMLHttpRequest' };
      let body;
      if (json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(json);
      } else if (form) {
        body = form;
      }
      const response = await fetch(api + url, { method, headers, body, signal: AbortSignal.timeout(60000) });
      const text = await response.text();
      let parsed = text;
      try { parsed = JSON.parse(text); } catch (e) { /* not JSON */ }
      return { status: response.status, body: parsed };
    };
    await applyProfile(request);

    // The patches by the name "OWL" (no WordPress id, as migrated), and one fixture.
    const patches = db.collection('patches');
    const named = await patches.updateMany(
      { 'author.name': 'OWL', 'author.wordpressId': { $exists: false } },
      { $set: { 'author.wordpressId': OWL.wpUserId } }
    );
    let handed = 0;
    const listFile = process.argv[2];
    if (listFile) {
      const fixture = JSON.parse(fs.readFileSync(listFile, 'utf8')).find(p => p.key === 'maximilian');
      if (fixture) {
        const r = await patches.updateOne({ _id: new ObjectId(fixture.id) }, { $set: { 'author.wordpressId': OWL.wpUserId, 'author.name': 'OWL' } });
        handed = r.modifiedCount;
      }
    }
    process.stderr.write(`owl author: user ${OWL.wpUserId} with ${Object.keys(OWL.profile).length} profile settings and an avatar; ` +
      `${named.modifiedCount} patch(es) by the name OWL and ${handed} fixture handed over\n`);
  } finally {
    await db.collection('sessions').deleteOne({ sidHash });
    await db.close();
  }
};

module.exports = { OWL, applyProfile };

if (require.main === module) {
  main().catch(error => {
    process.stderr.write((error && error.stack) || String(error));
    process.stderr.write('\n');
    process.exit(1);
  });
}
