'use strict';

/**
 * The values the migration handles, the same whichever way a document arrived (mongodump BSON, mongoexport JSON
 * or read back from MongoDB): plain objects, arrays, strings, numbers, booleans, null, Date, Buffer, and ObjectId
 * below. `normalize` turns a document read through the MongoDB driver into this form; `equal` compares two of
 * them (object keys in any order, arrays in order).
 */

const HEX24 = /^[0-9a-f]{24}$/i;

class ObjectId {
  constructor(hex) {
    if (typeof hex !== 'string' || !HEX24.test(hex)) {
      throw new Error(`Invalid ObjectId: ${hex}`);
    }
    this.hex = hex.toLowerCase();
  }

  toHexString() {
    return this.hex;
  }

  toString() {
    return this.hex;
  }

  toJSON() {
    return this.hex;
  }
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  !(value instanceof Date) && !Buffer.isBuffer(value) && !(value instanceof ObjectId);

/** A driver value (mongodb's ObjectID, Binary, Long) in the form above. */
const normalize = value => {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof ObjectId || value instanceof Date || Buffer.isBuffer(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(normalize);
  }
  const type = value._bsontype;
  if (type === 'ObjectID' || type === 'ObjectId') {
    return new ObjectId(value.toHexString());
  }
  if (type === 'Binary') {
    return Buffer.from(value.buffer.slice(0, value.position));
  }
  if (type === 'Long') {
    return value.toNumber();
  }
  if (type === 'Double' || type === 'Int32') {
    return value.valueOf();
  }
  const out = {};
  Object.keys(value).forEach(key => {
    out[key] = normalize(value[key]);
  });
  return out;
};

const equal = (a, b) => {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (a instanceof ObjectId || b instanceof ObjectId) {
    return a instanceof ObjectId && b instanceof ObjectId && a.hex === b.hex;
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Buffer.isBuffer(a) || Buffer.isBuffer(b)) {
    return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).filter(k => a[k] !== undefined);
    const kb = Object.keys(b).filter(k => b[k] !== undefined);
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]));
  }
  return false;
};

/** A deep copy (ObjectId, Date and Buffer copied too). */
const clone = value => {
  if (value instanceof ObjectId) {
    return new ObjectId(value.hex);
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.from(value);
  }
  if (Array.isArray(value)) {
    return value.map(clone);
  }
  if (isPlainObject(value)) {
    const out = {};
    Object.keys(value).forEach(key => {
      out[key] = clone(value[key]);
    });
    return out;
  }
  return value;
};

module.exports = { ObjectId, normalize, equal, clone, isPlainObject };
