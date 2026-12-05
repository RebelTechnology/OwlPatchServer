#!/bin/sh
# Update the vendored pd-editor pack (spa/vendor/pd-editor) from a pack directory that pd-editor's
# scripts/pack-for-owlps.sh wrote (the tarballs and MANIFEST.json), so that one commit holds the whole update.
#
#   scripts/update-pd-editor.sh <pack-dir>
#
# It refuses, and changes nothing, when the pack is incomplete, a tarball's sha256 does not match the pack's
# MANIFEST.json, or the pack's set of packages differs from the vendored one (a new package needs a decision on
# where it goes in spa/package.json). Otherwise it
#   - replaces the files in spa/vendor/pd-editor and deletes the files of the old pack,
#   - updates the exact file: paths in spa/package.json (dependencies and overrides),
#   - updates the pd-editor entries of spa/package-lock.json (version, path, integrity and the dependency
#     fields, which come from each tarball's package.json),
#   - prints the old and new pd-editor commit and every package version that changed.
# It never runs npm. Afterwards: `cd spa && npm ci --prefer-offline` (the gate's 10-spa-build does), update the
# "Current set" paragraph of spa/vendor/pd-editor/README.md, and commit.
#
# UPDATE_PD_EDITOR_ROOT points the script at another copy of the repo (the gate check runs it in a temp copy).
set -eu
if [ $# -ne 1 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
  sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
  [ $# -eq 1 ] && exit 0
  exit 2
fi
root=${UPDATE_PD_EDITOR_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}
exec node - "$1" "$root" <<'EOF'
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const [ packDir, root ] = process.argv.slice(2);
const vendorDir = path.join(root, 'spa/vendor/pd-editor');
const pkgFile = path.join(root, 'spa/package.json');
const lockFile = path.join(root, 'spa/package-lock.json');
const refuse = (msg) => { console.error('update-pd-editor: ' + msg); process.exit(1); };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const sha = (buf, algo, enc) => crypto.createHash(algo).update(buf).digest(enc);

// 1. The pack: MANIFEST.json, every tarball present, sha256 as listed.
if (!fs.existsSync(path.join(packDir, 'MANIFEST.json'))) refuse(`${packDir}/MANIFEST.json not found`);
const next = readJson(path.join(packDir, 'MANIFEST.json'));
if (!Array.isArray(next.packages) || !next.packages.length || !next.pdEditorCommit) refuse('MANIFEST.json has no pdEditorCommit and packages');
const bad = [];
const tarballs = new Map();
for (const p of next.packages) {
  const f = path.join(packDir, p.file);
  if (!fs.existsSync(f)) { bad.push(`${p.file} (${p.package}) is in MANIFEST.json but missing`); continue; }
  const buf = fs.readFileSync(f);
  const got = sha(buf, 'sha256', 'hex');
  if (got !== p.sha256) { bad.push(`${p.file}: sha256 ${got} does not match MANIFEST.json (${p.sha256})`); continue; }
  tarballs.set(p.package, buf);
}
if (bad.length) refuse('refusing the pack, nothing changed:\n  ' + bad.join('\n  '));

// The package.json inside each tarball (the lock entries are derived from it).
const inner = new Map();
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'update-pd-editor-'));
try {
  for (const p of next.packages) {
    const json = execFileSync('tar', [ 'xzOf', path.join(packDir, p.file), 'package/package.json' ], { maxBuffer: 1 << 24 });
    const j = JSON.parse(json.toString('utf8'));
    if (j.name !== p.package || j.version !== p.version) bad.push(`${p.file}: package.json says ${j.name}@${j.version}, MANIFEST.json says ${p.package}@${p.version}`);
    inner.set(p.package, j);
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
if (bad.length) refuse('refusing the pack, nothing changed:\n  ' + bad.join('\n  '));

// 2. The current set, and package.json / package-lock.json.
const prev = readJson(path.join(vendorDir, 'MANIFEST.json'));
const prevBy = new Map(prev.packages.map((p) => [ p.package, p ]));
const nextBy = new Map(next.packages.map((p) => [ p.package, p ]));
const added = [ ...nextBy.keys() ].filter((n) => !prevBy.has(n));
const removed = [ ...prevBy.keys() ].filter((n) => !nextBy.has(n));
if (added.length || removed.length) {
  refuse('refusing the pack, nothing changed: its set of packages differs from the vendored one'
    + (added.length ? `; new: ${added.join(', ')}` : '') + (removed.length ? `; gone: ${removed.join(', ')}` : '')
    + '. Edit spa/package.json (dependencies or overrides) for that by hand first, then rerun');
}

// package.json: replace the file: path of each package, keeping the file's formatting.
let pkgText = fs.readFileSync(pkgFile, 'utf8');
for (const [ name, p ] of nextBy) {
  const old = prevBy.get(name);
  const re = new RegExp(`("${name.replace(/[/@.]/g, '\\$&')}": ")file:vendor/pd-editor/${old.file.replace(/[.]/g, '\\.')}(")`, 'g');
  let n = 0;
  pkgText = pkgText.replace(re, (m, a, b) => { n++; return `${a}file:vendor/pd-editor/${p.file}${b}`; });
  if (n === 0) refuse(`spa/package.json does not reference file:vendor/pd-editor/${old.file} (${name}); nothing changed`);
}

// package-lock.json: entries whose resolved path is a vendored file, matched by the package name in the key.
const lock = readJson(lockFile);
const derived = [ 'license', 'dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta', 'bin', 'engines' ];
const lead = [ 'version', 'resolved', 'integrity' ];
let lockEntries = 0;
for (const [ key, entry ] of Object.entries(lock.packages)) {
  const m = /(?:^|\/)node_modules\/(@pd-editor\/[^/]+)$/.exec(key);
  if (!m || !String(entry.resolved || '').startsWith('file:vendor/pd-editor/')) continue;
  const name = m[1];
  const p = nextBy.get(name);
  if (!p) refuse(`package-lock.json has ${key}, which the pack does not provide; nothing changed`);
  const j = inner.get(name);
  const fresh = { version: p.version, resolved: `file:vendor/pd-editor/${p.file}`, integrity: 'sha512-' + sha(tarballs.get(name), 'sha512', 'base64') };
  for (const k of Object.keys(entry)) if (!lead.includes(k) && !derived.includes(k)) fresh[k] = entry[k];
  for (const k of derived) if (j[k] !== undefined && !(typeof j[k] === 'object' && !Object.keys(j[k]).length)) fresh[k] = j[k];
  lock.packages[key] = fresh;
  lockEntries++;
}
if (!lockEntries) refuse('package-lock.json has no vendored pd-editor entries; nothing changed');
const root0 = lock.packages[''];
for (const field of [ 'dependencies', 'devDependencies' ]) {
  for (const [ name, v ] of Object.entries((root0 && root0[field]) || {})) {
    if (nextBy.has(name) && String(v).startsWith('file:vendor/pd-editor/')) root0[field][name] = `file:vendor/pd-editor/${nextBy.get(name).file}`;
  }
}

// 3. Write: package.json, package-lock.json, then the vendored files.
fs.writeFileSync(pkgFile, pkgText);
fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n');
for (const p of prev.packages) fs.rmSync(path.join(vendorDir, p.file), { force: true });
for (const p of next.packages) fs.copyFileSync(path.join(packDir, p.file), path.join(vendorDir, p.file));
fs.copyFileSync(path.join(packDir, 'MANIFEST.json'), path.join(vendorDir, 'MANIFEST.json'));

// 4. What changed.
console.log(`pd-editor commit: ${prev.pdEditorCommit} (${prev.ref}) -> ${next.pdEditorCommit} (${next.ref})`);
let changed = 0;
for (const [ name, p ] of nextBy) {
  const old = prevBy.get(name);
  if (old.version !== p.version) { console.log(`  ${name}: ${old.version} -> ${p.version}`); changed++; }
  else if (old.sha256 !== p.sha256) { console.log(`  ${name}: ${p.version} (content changed, same version)`); changed++; }
}
if (!changed) console.log('  no package changed');
console.log(`updated ${path.relative(process.cwd(), pkgFile) || pkgFile}, package-lock.json (${lockEntries} entries) and ${next.packages.length} tarballs.`);
console.log('next: cd spa && npm ci --prefer-offline; update the "Current set" paragraph of spa/vendor/pd-editor/README.md; commit.');
EOF
