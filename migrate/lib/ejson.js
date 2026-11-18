'use strict';

/**
 * Reads mongoexport output: one JSON document per line (the default) or one JSON array (`--jsonArray`), in
 * MongoDB Extended JSON, any version mongoexport has written: v1 "strict" (`{"$date": "2015-..."}` or
 * `{"$date": 1442...}`) and v2 canonical or relaxed (`{"$date": {"$numberLong": "..."}}`, `{"$numberInt": "7"}`).
 * Wrappers a patch document cannot hold are an error.
 */

const { ObjectId, isPlainObject } = require('./values');

class EjsonError extends Error {}

const numberOf = (text, what) => {
  const n = Number(text);
  if (typeof text !== 'string' || text.trim() === '' || Number.isNaN(n) && text !== 'NaN') {
    throw new EjsonError(`Bad ${what}: ${JSON.stringify(text)}.`);
  }
  if (what === '$numberLong' && !Number.isSafeInteger(n)) {
    throw new EjsonError(`$numberLong ${text} is too large for a number.`);
  }
  return n;
};

const dateOf = value => {
  let ms;
  if (typeof value === 'number') {
    ms = value;
  } else if (typeof value === 'string') {
    ms = Date.parse(value);
  } else if (isPlainObject(value) && typeof value.$numberLong === 'string') {
    ms = numberOf(value.$numberLong, '$numberLong');
  }
  if (typeof ms !== 'number' || Number.isNaN(ms)) {
    throw new EjsonError(`Bad $date: ${JSON.stringify(value)}.`);
  }
  return new Date(ms);
};

const revive = value => {
  if (Array.isArray(value)) {
    return value.map(revive);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const keys = Object.keys(value);
  if (keys.length >= 1 && keys[0].charAt(0) === '$') {
    const k = keys[0];
    if (k === '$oid' && keys.length === 1) {
      return new ObjectId(value.$oid);
    }
    if (k === '$date' && keys.length === 1) {
      return dateOf(value.$date);
    }
    if ((k === '$numberLong' || k === '$numberInt' || k === '$numberDouble') && keys.length === 1) {
      return numberOf(value[k], k);
    }
    if (k === '$undefined' && keys.length === 1) {
      return null;
    }
    if (k === '$binary') {
      const b = value.$binary;
      const base64 = isPlainObject(b) ? b.base64 : b; // v2 { base64, subType } or v1 "<base64>", "$type"
      if (typeof base64 !== 'string') {
        throw new EjsonError('Bad $binary.');
      }
      return Buffer.from(base64, 'base64');
    }
    throw new EjsonError(`Unsupported Extended JSON value ${k}.`);
  }
  const out = {};
  keys.forEach(key => {
    out[key] = revive(value[key]);
  });
  return out;
};

/** All the documents of a mongoexport file's contents (a string). */
const parseAll = text => {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.charAt(0) === '[') {
    let array;
    try {
      array = JSON.parse(trimmed);
    } catch (e) {
      throw new EjsonError(`Not JSON: ${e.message}`);
    }
    return array.map(revive);
  }
  const docs = [];
  trimmed.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) {
      return;
    }
    try {
      docs.push(revive(JSON.parse(line)));
    } catch (e) {
      throw new EjsonError(`Line ${i + 1}: ${e.message}`);
    }
  });
  return docs;
};

/** The relaxed Extended JSON (v2) of a value: what mongoexport of MongoDB 4.4 writes. For the fixtures. */
const stringify = value => JSON.stringify(value, function replacer(key, v) {
  const raw = this[key];
  if (raw instanceof ObjectId) {
    return { $oid: raw.hex };
  }
  if (raw instanceof Date) {
    return { $date: raw.toISOString() };
  }
  if (Buffer.isBuffer(raw)) {
    return { $binary: { base64: raw.toString('base64'), subType: '00' } };
  }
  if (typeof raw === 'number' && Number.isInteger(raw) && Math.abs(raw) > 0x7fffffff) {
    return { $numberLong: String(raw) };
  }
  return v;
});

module.exports = { parseAll, stringify, EjsonError };
