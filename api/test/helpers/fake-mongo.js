// An in-memory stand-in for the parts of monk 3 / MongoDB that the API uses.
//
// It is not a general Mongo: it implements the query operators, update
// operators and aggregation stages the models call, and nothing else. monk's
// own `util.cast` is used for `_id` casting, so a malformed id fails the same
// way (synchronously, with the same message) as against a real server.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cast } = require('monk/lib/util');
const { id: toObjectId } = require('monk/lib/helpers');

const clone = value => {
  if (value instanceof RegExp || value instanceof Date || (value && typeof value.toHexString === 'function')) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(clone);
  }
  if (value && typeof value === 'object') {
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = clone(value[key]);
    }
    return copy;
  }
  return value;
};

const isId = value => value && typeof value.toHexString === 'function';
const same = (a, b) => (isId(a) || isId(b) ? String(a) === String(b) : a === b);

// All values found at a dotted path, looking through arrays.
const valuesAt = (doc, path) => {
  let current = [doc];
  for (const key of path.split('.')) {
    const next = [];
    for (const item of current) {
      if (Array.isArray(item)) {
        for (const element of item) {
          if (element && key in Object(element)) {
            next.push(element[key]);
          }
        }
      } else if (item && typeof item === 'object' && key in item) {
        next.push(item[key]);
      }
    }
    current = next;
  }
  return current.flatMap(value => (Array.isArray(value) ? [value, ...value] : [value]));
};

const matchCondition = (values, condition) => {
  if (condition instanceof RegExp) {
    return values.some(value => typeof value === 'string' && condition.test(value));
  }
  if (condition && typeof condition === 'object' && !isId(condition)) {
    return Object.keys(condition).every(op => {
      if (op === '$ne') {
        return !values.some(value => same(value, condition.$ne));
      }
      if (op === '$gte') {
        return values.some(value => value >= condition.$gte);
      }
      if (op === '$lte') {
        return values.some(value => value <= condition.$lte);
      }
      if (op === '$in') {
        return values.some(value => condition.$in.some(candidate => same(value, candidate)));
      }
      if (op === '$elemMatch') {
        return values.some(value => Array.isArray(value) && value.some(item => matches(item, condition.$elemMatch)));
      }
      throw new Error(`fake-mongo: unsupported query operator ${op}`);
    });
  }
  return values.some(value => same(value, condition));
};

const matches = (doc, query) =>
  Object.keys(query).every(key => {
    if (key === '$or') {
      return query.$or.some(sub => matches(doc, sub));
    }
    if (key === '$and') {
      return query.$and.every(sub => matches(doc, sub));
    }
    const condition = query[key];
    if (condition && typeof condition === 'object' && Object.keys(condition).join() === '$exists') {
      // By path only, so `list.<n>` is the n-th element of an array (no search through arrays).
      return (getPath(doc, key) !== undefined) === !!condition.$exists;
    }
    return matchCondition(valuesAt(doc, key), condition);
  });

const getPath = (doc, path) => {
  let current = doc;
  for (const key of path.split('.')) {
    if (current == null || typeof current !== 'object' || !(key in current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
};

const setPath = (doc, path, value) => {
  const keys = path.split('.');
  let current = doc;
  keys.slice(0, -1).forEach(key => {
    if (!current[key] || typeof current[key] !== 'object') {
      current[key] = {};
    }
    current = current[key];
  });
  current[keys[keys.length - 1]] = value;
};

const evaluate = (doc, expression) => {
  if (typeof expression === 'string' && expression[0] === '$') {
    return getPath(doc, expression.slice(1));
  }
  if (expression && expression.$toLower !== undefined) {
    const value = evaluate(doc, expression.$toLower);
    return typeof value === 'string' ? value.toLowerCase() : '';
  }
  throw new Error('fake-mongo: unsupported expression ' + JSON.stringify(expression));
};

const project = (doc, spec) => {
  const out = {};
  if (spec._id !== 0 && '_id' in doc) {
    out._id = doc._id;
  }
  for (const key of Object.keys(spec)) {
    if (key === '_id') {
      continue;
    }
    if (spec[key] === 1) {
      const value = getPath(doc, key);
      if (value !== undefined) {
        setPath(out, key, clone(value));
      }
    } else {
      setPath(out, key, evaluate(doc, spec[key]));
    }
  }
  return out;
};

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const stages = {
  $match: (docs, query) => docs.filter(doc => matches(doc, query)),
  $project: (docs, spec) => docs.map(doc => project(doc, spec)),
  $sort: (docs, spec) =>
    docs.slice().sort((a, b) => {
      for (const key of Object.keys(spec)) {
        const result = compare(getPath(a, key), getPath(b, key)) * spec[key];
        if (result) {
          return result;
        }
      }
      return 0;
    }),
  $unwind: (docs, path) =>
    docs.flatMap(doc => {
      const key = path.slice(1);
      const value = getPath(doc, key);
      return Array.isArray(value) ? value.map(item => ({ ...doc, [key]: item })) : [];
    }),
  $group: (docs, spec) => {
    const groups = new Map();
    docs.forEach(doc => {
      const key = evaluate(doc, spec._id);
      if (!groups.has(key)) {
        groups.set(key, { _id: key });
      }
    });
    return [...groups.values()];
  },
};

const applyUpdate = (doc, update) => {
  const operators = Object.keys(update).filter(key => key[0] === '$');
  if (!operators.length) { // replacement document
    const replacement = clone(update);
    if (replacement._id !== undefined && !same(replacement._id, doc._id)) {
      throw new Error('fake-mongo: the (immutable) field \'_id\' was found to have been altered');
    }
    replacement._id = doc._id;
    return replacement;
  }
  const out = clone(doc);
  operators.forEach(op => {
    Object.keys(update[op]).forEach(path => {
      const arg = update[op][path];
      const current = getPath(out, path);
      if (op === '$addToSet') {
        const list = Array.isArray(current) ? current : [];
        const items = arg && arg.$each ? arg.$each : [arg];
        items.forEach(item => {
          if (!list.some(existing => JSON.stringify(existing) === JSON.stringify(item))) {
            list.push(clone(item));
          }
        });
        setPath(out, path, list);
      } else if (op === '$pull') {
        const list = Array.isArray(current) ? current : [];
        setPath(out, path, list.filter(item => !matches(item, arg)));
      } else if (op === '$set') {
        setPath(out, path, clone(arg));
      } else if (op === '$unset') {
        const parts = path.split('.');
        const last = parts.pop();
        const parent = parts.length ? getPath(out, parts.join('.')) : out;
        if (parent && typeof parent === 'object') {
          delete parent[last];
        }
      } else if (op === '$inc') {
        setPath(out, path, (current || 0) + arg);
      } else {
        throw new Error(`fake-mongo: unsupported update operator ${op}`);
      }
    });
  });
  return out;
};

const duplicateKey = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

class FakeCollection {
  constructor() {
    this.docs = [];
    this.uniques = []; // field names with a unique index (single-field indexes only)
  }

  index(fields, options = {}) {
    const keys = Object.keys(fields);
    if (options.unique && keys.length === 1) {
      this.uniques.push(keys[0]);
    }
    return Promise.resolve(keys.join('_'));
  }

  _checkUnique(doc, ignore) {
    this.uniques.forEach(field => {
      const value = getPath(doc, field);
      if (value !== undefined && this.docs.some(other => other !== ignore && getPath(other, field) === value)) {
        throw duplicateKey();
      }
    });
  }

  // The result of `find` and friends is a copy, as with a real driver.
  _all() {
    return this.docs.map(clone);
  }

  aggregate(pipeline) {
    return Promise.resolve().then(() => {
      let docs = this._all();
      pipeline.forEach(stage => {
        const [name] = Object.keys(stage);
        if (!stages[name]) {
          throw new Error(`fake-mongo: unsupported stage ${name}`);
        }
        docs = stages[name](docs, stage[name]);
      });
      return docs;
    });
  }

  find(query = {}, opts = {}) {
    query = cast(clone(query));
    return Promise.resolve().then(() => {
      const fields = opts.fields || {};
      return this._all()
        .filter(doc => matches(doc, query))
        .map(doc => (Object.keys(fields).length ? project(doc, fields) : doc));
    });
  }

  findOne(query = {}) {
    query = cast(clone(query));
    return Promise.resolve().then(() => this._all().find(doc => matches(doc, query)) || null);
  }

  insert(data) {
    data = cast(clone(data));
    return Promise.resolve().then(() => {
      if (data._id === undefined) {
        data._id = toObjectId();
      }
      this._checkUnique(data);
      this.docs.push(clone(data));
      return clone(data);
    });
  }

  update(query, update) {
    query = cast(clone(query));
    update = cast(clone(update));
    return Promise.resolve().then(() => {
      const index = this.docs.findIndex(doc => matches(doc, query));
      if (index === -1) {
        return { ok: 1, n: 0, nModified: 0 };
      }
      this.docs[index] = applyUpdate(this.docs[index], update);
      return { ok: 1, n: 1, nModified: 1 };
    });
  }

  remove(query) {
    query = cast(clone(query));
    return Promise.resolve().then(() => {
      const before = this.docs.length;
      this.docs = this.docs.filter(doc => !matches(doc, query));
      return { ok: 1, n: before - this.docs.length };
    });
  }
}

// What `monk(connectionString)` returns: a thenable manager with `get`. It
// resolves (to a plain object, so it does not resolve to itself forever)
// as soon as it is awaited, like a connected manager.
export const createFakeDb = () => {
  const collections = {};
  return {
    get: name => (collections[name] = collections[name] || new FakeCollection()),
    then: (resolve, reject) => Promise.resolve({}).then(resolve, reject),
  };
};
