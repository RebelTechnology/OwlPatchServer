'use strict';

// The dump readers: mongodump BSON and mongoexport JSON, and the WordPress users file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { decodeAll, BsonError } = require('../lib/bson');
const { parseAll, stringify, EjsonError } = require('../lib/ejson');
const { readDump, readUsers, findDump, SourceError } = require('../lib/source');
const { ObjectId, equal } = require('../lib/values');

const FIXTURES = path.join(__dirname, '..', 'fixtures');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'opl-migrate-'));

test('the BSON fixture (written by mongodump of mongo:4.4) holds the same documents as the JSON one', () => {
  const bson = readDump(path.join(FIXTURES, 'patches.bson'));
  const json = readDump(path.join(FIXTURES, 'synthetic', 'dump', 'patches.json'));
  assert.strictEqual(bson.length, json.length);
  const byId = new Map(json.map(d => [ d._id.hex, d ]));
  bson.forEach(doc => assert.ok(equal(doc, byId.get(doc._id.hex)), `${doc._id.hex} differs`));
  const legacy = bson.find(d => d.name === 'Legacy Chorus');
  assert.strictEqual(legacy.creationTimeUtc, 1442000000000); // an int64 in the BSON
  assert.strictEqual(legacy.author.wordpressId, '9');
});

// A BSON document by hand: { _id: ObjectId, d: Date, n: int64, b: binary, x: 1.5, t: true, z: null, a: [int32] }.
const handMade = () => {
  const parts = [];
  const el = (type, name, value) => parts.push(Buffer.concat([ Buffer.from([ type ]), Buffer.from(name + '\0', 'utf8'), value ]));
  const i64 = v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
  const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
  const dbl = v => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
  const doc = elements => { const body = Buffer.concat(elements); return Buffer.concat([ i32(body.length + 5), body, Buffer.from([ 0 ]) ]); };
  el(0x07, '_id', Buffer.from('5a1b2c3d4e5f607182930001', 'hex'));
  el(0x09, 'd', i64(Date.UTC(2020, 0, 2)));
  el(0x12, 'n', i64(1442000000000));
  el(0x05, 'b', Buffer.concat([ i32(3), Buffer.from([ 0 ]), Buffer.from('abc') ]));
  el(0x01, 'x', dbl(1.5));
  el(0x08, 't', Buffer.from([ 1 ]));
  el(0x0a, 'z', Buffer.alloc(0));
  el(0x04, 'a', doc([ Buffer.concat([ Buffer.from([ 0x10 ]), Buffer.from('0\0'), i32(-7) ]) ]));
  el(0x02, 's', Buffer.concat([ i32(4), Buffer.from('Ärg'.slice(0, 2), 'utf8'), Buffer.from([ 0 ]) ]));
  return doc(parts);
};

test('the BSON reader decodes every type a patch can hold, documents back to back', () => {
  const one = handMade();
  const docs = decodeAll(Buffer.concat([ one, one ]));
  assert.strictEqual(docs.length, 2);
  const d = docs[0];
  assert.ok(d._id instanceof ObjectId && d._id.hex === '5a1b2c3d4e5f607182930001');
  assert.strictEqual(d.d.toISOString(), '2020-01-02T00:00:00.000Z');
  assert.strictEqual(d.n, 1442000000000);
  assert.strictEqual(d.b.toString(), 'abc');
  assert.strictEqual(d.x, 1.5);
  assert.strictEqual(d.t, true);
  assert.strictEqual(d.z, null);
  assert.deepStrictEqual(d.a, [ -7 ]);
  assert.strictEqual(d.s, 'Är');
});

test('the BSON reader refuses a truncated file and a type it does not know', () => {
  const one = handMade();
  assert.throws(() => decodeAll(one.subarray(0, one.length - 3)), BsonError);
  const odd = Buffer.from(one);
  odd[4] = 0x13; // the first element becomes a decimal128
  assert.throws(() => decodeAll(odd), /Unsupported BSON type 0x13/);
});

test('mongoexport JSON: v1 strict and v2 forms, one per line or --jsonArray', () => {
  const lines = [
    '{"_id":{"$oid":"5a1b2c3d4e5f607182930001"},"t":{"$date":"2015-09-11T19:33:20.000Z"},"n":{"$numberLong":"1442000000000"}}',
    '{"_id":{"$oid":"5a1b2c3d4e5f607182930002"},"t":{"$date":{"$numberLong":"1442000000000"}},"i":{"$numberInt":"7"},"f":{"$numberDouble":"1.5"}}',
    '{"_id":{"$oid":"5a1b2c3d4e5f607182930003"},"t":{"$date":1442000000000},"b":{"$binary":"YWJj","$type":"00"},"u":{"$undefined":true}}',
  ];
  const docs = parseAll(lines.join('\r\n') + '\n\n');
  assert.strictEqual(docs.length, 3);
  docs.forEach(d => assert.strictEqual(d.t.getTime(), 1442000000000));
  assert.strictEqual(docs[0].n, 1442000000000);
  assert.strictEqual(docs[1].i, 7);
  assert.strictEqual(docs[1].f, 1.5);
  assert.strictEqual(docs[2].b.toString(), 'abc');
  assert.strictEqual(docs[2].u, null);
  const array = parseAll(`[${lines.join(',')}]`);
  assert.ok(equal(array, docs));
  assert.throws(() => parseAll('{"r":{"$regex":"x","$options":""}}'), EjsonError);
  assert.throws(() => parseAll('{"a":1}\n{not json'), /Line 2/);
});

test('stringify writes what parseAll reads back', () => {
  const doc = { _id: new ObjectId('5a1b2c3d4e5f607182930001'), when: new Date(5), big: 1442000000000, small: 3, b: Buffer.from('x') };
  assert.ok(equal(parseAll(stringify(doc))[0], doc));
});

test('the WordPress users file: wp-cli JSON, or mysql --batch with or without its header', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify([ { ID: 7, display_name: 'Martin' }, { ID: '9', display_name: 'Ada' } ]));
    assert.deepStrictEqual([ ...readUsers(path.join(dir, 'a.json')) ], [ [ 7, 'Martin' ], [ 9, 'Ada' ] ]);
    fs.writeFileSync(path.join(dir, 'b.tsv'), 'ID\tdisplay_name\n7\tMartin\\tK\n9\tAda\n');
    assert.deepStrictEqual([ ...readUsers(path.join(dir, 'b.tsv')) ], [ [ 7, 'Martin\tK' ], [ 9, 'Ada' ] ]);
    fs.writeFileSync(path.join(dir, 'c.tsv'), '7\tMartin\n');
    assert.deepStrictEqual([ ...readUsers(path.join(dir, 'c.tsv')) ], [ [ 7, 'Martin' ] ]);
    fs.writeFileSync(path.join(dir, 'd.json'), JSON.stringify([ { ID: 'x', display_name: 'Nobody' } ]));
    assert.throws(() => readUsers(path.join(dir, 'd.json')), SourceError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the live mongoexport (a live-data subset) and wp_users shapes: relaxed numbers, a patch without an author, no TSV header', () => {
  // Shortened lines in the shape of the operator's mongo/dump.json: times as plain numbers, a star time in
  // exponent notation, parameter ids as 0.0, a newline in a string, a patch without author or github.
  const text = [
    '{"_id":{"$oid":"55074dcda82f90176ffe3bda"},"name":"FreeVerb","description":"a \\nb","author":{"name":"Marek Bereza"},' +
      '"parameters":[{"id":0.0,"name":"Room Size","io":"input","type":"float"},{"id":80.0,"name":"pushbutton","io":"input","type":"bool"}],' +
      '"github":["https://github.com/pingdynasty/OwlPatches/blob/master/FreeVerbPatch.hpp"],"published":true,' +
      '"creationTimeUtc":1426542155534,"seoName":"FreeVerb","downloadCount":268,"starList":[{"userId":43879,"timeStamp":1.673217440965E+12}]}',
    '{"_id":{"$oid":"56bb64169bb151272d3b7a32"},"name":"Simple Sampler","published":false,"seoName":"Simple_Sampler","creationTimeUtc":1455121430487,"parameters":[]}',
    '',
  ].join('\n');
  const [ freeverb, sampler ] = parseAll(text);
  assert.strictEqual(freeverb._id.hex, '55074dcda82f90176ffe3bda');
  assert.strictEqual(freeverb.description, 'a \nb');
  assert.strictEqual(freeverb.parameters[0].id, 0);
  assert.strictEqual(freeverb.parameters[1].id, 80);
  assert.strictEqual(freeverb.creationTimeUtc, 1426542155534);
  assert.strictEqual(freeverb.starList[0].timeStamp, 1673217440965);
  assert.strictEqual(sampler.author, undefined);
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'users.tsv'), '2\tgiom\n3\ttom\n4\tMartin Klang\n');
    assert.deepStrictEqual([ ...readUsers(path.join(dir, 'users.tsv')) ], [ [ 2, 'giom' ], [ 3, 'tom' ], [ 4, 'Martin Klang' ] ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the dump is found below dump/, at any depth, and must be one file', () => {
  const dir = tmp();
  try {
    assert.throws(() => findDump(dir), /No dump found/);
    fs.mkdirSync(path.join(dir, 'dump', 'owl'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'dump', 'owl', 'patches.bson'), '');
    fs.writeFileSync(path.join(dir, 'dump', 'owl', 'patches.metadata.json'), '{}');
    assert.strictEqual(findDump(dir), path.join(dir, 'dump', 'owl', 'patches.bson'));
    fs.writeFileSync(path.join(dir, 'dump', 'owl', 'sessions.bson'), '');
    assert.strictEqual(findDump(dir), path.join(dir, 'dump', 'owl', 'patches.bson'));
    fs.writeFileSync(path.join(dir, 'dump', 'patches.json'), '');
    assert.throws(() => findDump(dir), /More than one dump/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
