#!/usr/bin/env node
'use strict';
// Checks that a seeded stack serves the Pd seed (pd-seed.js) back as tracked:
//
//   node check-pd-seed.js <api base>      the API's root: http://127.0.0.1:3000, or http://127.0.0.1:8742/api
//                                         behind a front door (pd-editor's bin/owlps-local)
//
// For each Pd seed patch: GET /patch/?seoName= answers it with its compilationType, author and `github` list (the
// stored files' URL paths, main file first); GET /patch/:id/files/:name answers each file with the tracked file's
// bytes, unchanged, and a strong ETag that is their sha256 (and 304 to If-None-Match with it); the anonymous
// GET /patches lists the patch. Prints `PD-SEED OK <patches> patches <files> files`; exits 1 on any difference.
// Unauthenticated GETs only, against the given local stack.

const crypto = require('crypto');
const fs = require('fs');
const pd = require('./pd-seed');

const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[A-Za-z0-9._-]+)*$/.test(base)) {
  console.error('usage: node check-pd-seed.js http://127.0.0.1:<port>[/api]');
  process.exit(2);
}

const tagOf = buffer => `"${crypto.createHash('sha256').update(buffer).digest('hex')}"`;
const bad = [];
const expect = (ok, what) => {
  if (!ok) bad.push(what);
};

async function main() {
  const list = await (await fetch(`${base}/patches`)).json();
  const listed = new Set((list.result || []).map(p => String(p._id)));
  let checked = 0;
  for (const want of pd.patches) {
    const id = want._id;
    const res = await fetch(`${base}/patch/?seoName=${encodeURIComponent(want.seoName)}`);
    const got = res.status === 200 ? (await res.json()).result : null;
    if (!got) {
      bad.push(`${want.name}: GET /patch/?seoName=${want.seoName} answered ${res.status}`);
      continue;
    }
    expect(String(got._id) === id, `${want.name}: _id ${got._id}, expected ${id}`);
    expect(got.compilationType === want.compilationType, `${want.name}: compilationType ${got.compilationType}`);
    expect(got.author && got.author.wordpressId === want.author.wordpressId, `${want.name}: author ${JSON.stringify(got.author)}`);
    expect(JSON.stringify(got.github) === JSON.stringify(want.github), `${want.name}: github ${JSON.stringify(got.github)}`);
    expect(listed.has(id), `${want.name}: not in the anonymous GET /patches`);
    for (const f of pd.files[id]) {
      const tracked = fs.readFileSync(f.from);
      const r = await fetch(`${base}/patch/${id}/files/${f.name}`);
      const bytes = Buffer.from(await r.arrayBuffer());
      const etag = r.headers.get('etag');
      expect(r.status === 200, `${want.name}/${f.name}: status ${r.status}`);
      expect(bytes.equals(tracked), `${want.name}/${f.name}: ${bytes.length} bytes differ from ${f.from} (${tracked.length} bytes)`);
      expect(etag === tagOf(tracked), `${want.name}/${f.name}: ETag ${etag}, expected ${tagOf(tracked)}`);
      const again = await fetch(`${base}/patch/${id}/files/${f.name}`, { headers: { 'If-None-Match': String(etag) } });
      expect(again.status === 304, `${want.name}/${f.name}: If-None-Match answered ${again.status}`);
      checked++;
    }
  }
  expect(checked === pd.fileCount, `checked ${checked} files, expected ${pd.fileCount}`);
  if (bad.length) {
    console.error('check-pd-seed: ' + bad.join('\ncheck-pd-seed: '));
    process.exit(1);
  }
  console.log(`PD-SEED OK ${pd.patches.length} patches ${checked} files`);
}

main().catch(err => {
  console.error('check-pd-seed: ' + (err && err.stack || err));
  process.exit(1);
});
