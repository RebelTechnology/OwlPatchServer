'use strict';

/**
 * Where the migration writes documents: the new site's MongoDB (`mongo`) or, for tests and for a dry run with no
 * database, memory (`memory`). Both have the same methods; documents go in and come out in the form of values.js.
 *
 * The MongoDB store uses the API's own driver (api/node_modules/mongodb, 2.2, for the Mongo 4.4 the stack runs),
 * found next to this repo's api/ or in the API image (/api), so the migration needs no install of its own.
 */

const path = require('path');

const { ObjectId, normalize, clone } = require('./values');

const USERS = 'users';

const memory = () => {
  const patches = new Map();
  const users = new Map();
  return {
    kind: 'memory',
    patches,
    users,
    async findPatch(hex) {
      return patches.has(hex) ? clone(patches.get(hex)) : null;
    },
    async patchIds() {
      return [ ...patches.keys() ];
    },
    async insertPatch(doc) {
      patches.set(doc._id.hex, clone(doc));
    },
    async replacePatch(doc) {
      patches.set(doc._id.hex, clone(doc));
    },
    async findUser(wpUserId) {
      return users.has(wpUserId) ? clone(users.get(wpUserId)) : null;
    },
    async insertUser(doc) {
      users.set(doc.wpUserId, clone(doc));
    },
    async setUserDisplayName(wpUserId, displayName) {
      users.get(wpUserId).displayName = displayName;
    },
    async close() {},
  };
};

const resolveDriver = () => {
  const paths = [ process.env.API_DIR, path.join(__dirname, '..', '..', 'api'), '/api' ].filter(Boolean);
  try {
    return require(require.resolve('mongodb', { paths }));
  } catch (e) {
    throw new Error(`The MongoDB driver was not found in ${paths.join(', ')} (run npm ci in api/, or run the migration in the API container).`);
  }
};

const mongo = async (url, collection) => {
  const driver = resolveDriver();
  const db = await driver.MongoClient.connect(url);
  const patches = db.collection(collection);
  const users = db.collection(USERS);
  const toDriver = value => {
    if (value instanceof ObjectId) {
      return new driver.ObjectID(value.hex);
    }
    if (Array.isArray(value)) {
      return value.map(toDriver);
    }
    if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
      const out = {};
      Object.keys(value).forEach(key => {
        out[key] = toDriver(value[key]);
      });
      return out;
    }
    return value;
  };
  return {
    kind: 'mongo',
    async findPatch(hex) {
      const doc = await patches.findOne({ _id: new driver.ObjectID(hex) });
      return doc ? normalize(doc) : null;
    },
    async patchIds() {
      const docs = await patches.find({}).project({ _id: 1 }).toArray();
      return docs.map(d => (d._id && d._id.toHexString ? d._id.toHexString() : String(d._id)));
    },
    async insertPatch(doc) {
      await patches.insertOne(toDriver(doc));
    },
    async replacePatch(doc) {
      const result = await patches.replaceOne({ _id: new driver.ObjectID(doc._id.hex) }, toDriver(doc));
      if (result.matchedCount !== 1) {
        throw new Error(`patch ${doc._id.hex} vanished while it was replaced`);
      }
    },
    async findUser(wpUserId) {
      const doc = await users.findOne({ wpUserId });
      return doc ? normalize(doc) : null;
    },
    async insertUser(doc) {
      await users.insertOne(toDriver(doc));
    },
    async setUserDisplayName(wpUserId, displayName) {
      await users.updateOne({ wpUserId }, { $set: { displayName } });
    },
    async close() {
      await db.close();
    },
  };
};

module.exports = { memory, mongo };
