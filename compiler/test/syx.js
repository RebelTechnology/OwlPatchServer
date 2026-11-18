'use strict';
// Checks an OWL firmware-upload .syx as OwlProgram's FirmwareSender writes it
// (FirmwareSender.cpp, sendPart; sysex.c; crc32.c), without --store/--run/--save tails:
//
//   every message  F0 7D <device> 10 <index: 5 bytes> <payload> F7, all payload bytes < 0x80,
//                  the index counting up from 0 in every message;
//   message 0      payload = the binary's length (5 bytes);
//   messages 1..n  payload = the binary, 8-to-7-bit encoded (data_to_sysex);
//   last message   payload = the CRC-32 (zlib polynomial) of the binary (5 bytes).
//
// A 32-bit value is 4 big-endian bytes encoded as 5. Returns { size, messages, crc, device, data }
// (data: the decoded binary) or throws.
//
// Usage as a script: node syx.js FILE [MIN_BYTES]

const fs = require('fs');

const MANUFACTURER = 0x7d;
const FIRMWARE_UPLOAD = 0x10;

let crcTable = null;
function crc32(buf, crc) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) crc = (crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

// sysex.c sysex_to_data: groups of 8, the first byte holding the top bits of the next 7.
function decode7(bytes) {
  const out = [];
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i % 8 === 0) bits = bytes[i];
    else { out.push((bytes[i] | ((bits & 1) << 7)) & 0xff); bits >>= 1; }
  }
  return Buffer.from(out);
}

function int32(bytes) {
  if (bytes.length !== 5) throw new Error('an encoded integer must be 5 bytes, got ' + bytes.length);
  const d = decode7(bytes);
  return ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
}

function messages(buf) {
  const list = [];
  let i = 0;
  while (i < buf.length) {
    if (buf[i] !== 0xf0) throw new Error('byte ' + i + ' is 0x' + buf[i].toString(16) + ', expected F0 (start of sysex)');
    const end = buf.indexOf(0xf7, i + 1);
    if (end < 0) throw new Error('the message at byte ' + i + ' has no F7');
    const body = buf.slice(i + 1, end);
    for (let j = 0; j < body.length; j++) {
      if (body[j] & 0x80) throw new Error('byte ' + (i + 1 + j) + ' inside a message has its top bit set');
    }
    list.push({ at: i, body });
    i = end + 1;
  }
  return list;
}

function check(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error('empty .syx');
  const msgs = messages(buf);
  if (msgs.length < 3) throw new Error('only ' + msgs.length + ' messages; expected length, data and checksum');
  let device = null;
  msgs.forEach((m, n) => {
    const b = m.body;
    if (b.length < 8) throw new Error('message ' + n + ' is too short');
    if (b[0] !== MANUFACTURER) throw new Error('message ' + n + ': manufacturer 0x' + b[0].toString(16) + ', expected 0x7d');
    if (device === null) device = b[1];
    if (b[1] !== device) throw new Error('message ' + n + ': device changes');
    if (b[2] !== FIRMWARE_UPLOAD) throw new Error('message ' + n + ': command 0x' + b[2].toString(16) + ', expected 0x10 (firmware upload)');
    const index = int32(b.slice(3, 8));
    if (index !== n) throw new Error('message ' + n + ' has index ' + index);
  });
  const first = msgs[0].body;
  if (first.length !== 13) throw new Error('message 0 must hold just the index and the length');
  const size = int32(first.slice(8, 13));
  const parts = msgs.slice(1, -1).map(m => decode7(m.body.slice(8)));
  const data = Buffer.concat(parts);
  if (data.length !== size) throw new Error('the header says ' + size + ' bytes, the data messages hold ' + data.length);
  const last = msgs[msgs.length - 1].body;
  if (last.length !== 13) throw new Error('the last message must hold just the index and the checksum');
  const want = int32(last.slice(8, 13));
  const got = crc32(data, 0);
  if (want !== got) throw new Error('checksum 0x' + want.toString(16) + ' in the file, 0x' + got.toString(16) + ' computed');
  return { size, messages: msgs.length, crc: got, device, data };
}

module.exports = { check, crc32, decode7 };

if (require.main === module) {
  const file = process.argv[2];
  const min = parseInt(process.argv[3] || '1024', 10);
  try {
    const r = check(fs.readFileSync(file));
    if (r.size < min) throw new Error('the binary is only ' + r.size + ' bytes; expected at least ' + min);
    console.log(file + ': well-formed OWL sysex, ' + r.size + ' bytes in ' + r.messages + ' messages, crc 0x' + r.crc.toString(16));
  } catch (e) {
    console.error(file + ': ' + e.message);
    process.exit(1);
  }
}
