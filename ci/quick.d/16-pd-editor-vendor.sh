#!/bin/sh
# The vendored pd-editor tarballs (spa/vendor/pd-editor) are never edited by hand: every file in
# MANIFEST.json must exist with its sha256, no tarball may be missing from the manifest, and
# spa/package.json must reference exactly the manifest's files. PD_EDITOR_VENDOR_DIR points the check at
# another directory (the test of this check corrupts a copy).
set -eu
cd "$(dirname "$0")/../.."
dir=${PD_EDITOR_VENDOR_DIR:-spa/vendor/pd-editor}
exec node - "$dir" spa/package.json <<'EOF'
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const [ dir, pkgFile ] = process.argv.slice(2);
const bad = [];
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'MANIFEST.json'), 'utf8'));
const listed = new Set();
for (const p of manifest.packages) {
  listed.add(p.file);
  const f = path.join(dir, p.file);
  if (!fs.existsSync(f)) { bad.push(`${p.file} (${p.package}) is in MANIFEST.json but missing`); continue; }
  const got = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  if (got !== p.sha256) bad.push(`${p.file}: sha256 ${got} does not match MANIFEST.json (${p.sha256}); vendored files are never edited by hand`);
}
for (const f of fs.readdirSync(dir)) {
  if (f.endsWith('.tgz') && !listed.has(f)) bad.push(`${f} is not in MANIFEST.json`);
}
// Every vendored file is what spa/package.json installs, and the other way round.
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
const used = new Set();
for (const field of [ 'dependencies', 'overrides' ]) {
  for (const v of Object.values(pkg[field] || {})) {
    const m = typeof v === 'string' && /^file:vendor\/pd-editor\/(.+)$/.exec(v);
    if (m) used.add(m[1]);
  }
}
if (!process.env.PD_EDITOR_VENDOR_DIR) {
  for (const f of listed) if (!used.has(f)) bad.push(`${f} is in MANIFEST.json but not used by ${pkgFile}`);
  for (const f of used) if (!listed.has(f)) bad.push(`${pkgFile} uses ${f}, which is not in MANIFEST.json`);
}
if (bad.length) { console.error('16-pd-editor-vendor: ' + bad.join('\n16-pd-editor-vendor: ')); process.exit(1); }
console.log(`pd-editor vendor: ok (${listed.size} tarballs, ${manifest.ref})`);
EOF
