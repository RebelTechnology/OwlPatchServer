'use strict';

/**
 * Reads a mongodump `.bson` file: BSON documents one after another (bsonspec.org). Only the types a patch
 * document can hold are decoded; anything else is an error naming the type, so a dump with something unexpected
 * is reported rather than half read.
 */

const { ObjectId } = require('./values');

class BsonError extends Error {}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

const cstring = (buf, at) => {
  const end = buf.indexOf(0, at);
  if (end < 0) {
    throw new BsonError(`Unterminated name at byte ${at}.`);
  }
  return { value: buf.toString('utf8', at, end), next: end + 1 };
};

/** Decodes the document at `at`; returns { value, next }. `array` makes it an array. */
const readDocument = (buf, at, array) => {
  if (at + 5 > buf.length) {
    throw new BsonError(`Truncated document at byte ${at}.`);
  }
  const size = buf.readInt32LE(at);
  const end = at + size;
  if (size < 5 || end > buf.length || buf[end - 1] !== 0) {
    throw new BsonError(`Bad document size ${size} at byte ${at}.`);
  }
  const out = array ? [] : {};
  let p = at + 4;
  while (p < end - 1) {
    const type = buf[p];
    const key = cstring(buf, p + 1);
    p = key.next;
    let value;
    switch (type) {
      case 0x01: // double
        value = buf.readDoubleLE(p);
        p += 8;
        break;
      case 0x02: { // string
        const len = buf.readInt32LE(p);
        value = buf.toString('utf8', p + 4, p + 4 + len - 1);
        p += 4 + len;
        break;
      }
      case 0x03: // embedded document
      case 0x04: { // array
        const doc = readDocument(buf, p, type === 0x04);
        value = doc.value;
        p = doc.next;
        break;
      }
      case 0x05: { // binary
        const len = buf.readInt32LE(p);
        const subtype = buf[p + 4];
        let start = p + 5;
        let length = len;
        if (subtype === 0x02) { // old binary: the length again inside
          length = buf.readInt32LE(start);
          start += 4;
        }
        value = Buffer.from(buf.subarray(start, start + length));
        p += 5 + len;
        break;
      }
      case 0x06: // undefined (deprecated)
        value = null;
        break;
      case 0x07: // ObjectId
        value = new ObjectId(buf.toString('hex', p, p + 12));
        p += 12;
        break;
      case 0x08: // boolean
        value = buf[p] === 1;
        p += 1;
        break;
      case 0x09: // UTC datetime
        value = new Date(Number(buf.readBigInt64LE(p)));
        p += 8;
        break;
      case 0x0a: // null
        value = null;
        break;
      case 0x10: // int32
        value = buf.readInt32LE(p);
        p += 4;
        break;
      case 0x12: { // int64
        const big = buf.readBigInt64LE(p);
        if (big > MAX_SAFE || big < -MAX_SAFE) {
          throw new BsonError(`int64 ${big} of "${key.value}" is too large for a number.`);
        }
        value = Number(big);
        p += 8;
        break;
      }
      default:
        throw new BsonError(`Unsupported BSON type 0x${type.toString(16)} ("${key.value}") at byte ${p}.`);
    }
    if (array) {
      out.push(value);
    } else {
      out[key.value] = value;
    }
  }
  return { value: out, next: end };
};

/** All the documents of a `.bson` file's contents. */
const decodeAll = buf => {
  const docs = [];
  let at = 0;
  while (at < buf.length) {
    const doc = readDocument(buf, at, false);
    docs.push(doc.value);
    at = doc.next;
  }
  return docs;
};

module.exports = { decodeAll, BsonError };
