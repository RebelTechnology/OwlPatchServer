#!/bin/sh
# scripts/update-pd-editor.sh, run in a temp copy of the repo (never the real spa/vendor/pd-editor or
# package-lock.json) on two small fixture packs derived from the vendored set:
#   pack A: wasm-link 0.1.2 -> 0.1.3 (and the exact pins on it), another commit;
#   pack B: A, plus a content change at the same version (runtime) and model 0.1.3 -> 0.1.4.
# It checks the printed versions, that old files are gone, that package.json and package-lock.json agree
# with the new MANIFEST.json, that the SPA installs offline from the result, and that the script refuses a
# pack whose sha256 does not match (and changes nothing).
set -eu
cd "$(dirname "$0")/../.."
repo=$(pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/update-pd-editor-check.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM
before=$(cat spa/package.json spa/package-lock.json spa/vendor/pd-editor/MANIFEST.json | sha256sum)

mkdir -p "$tmp/repo/scripts" "$tmp/repo/spa"
cp scripts/update-pd-editor.sh "$tmp/repo/scripts/"
cp spa/package.json spa/package-lock.json "$tmp/repo/spa/"
cp -r spa/vendor "$tmp/repo/spa/vendor"

# mkpack <outdir> <commit> <ref> <json: {pkgName: newVersion}> <json: [pkgName with changed content]>
cat > "$tmp/mkpack.js" <<'EOF'
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const [ src, out, commit, ref, bumpsJson, touchJson, work ] = process.argv.slice(2);
const bumps = JSON.parse(bumpsJson), touch = JSON.parse(touchJson);
const man = JSON.parse(fs.readFileSync(path.join(src, 'MANIFEST.json'), 'utf8'));
fs.mkdirSync(out, { recursive: true });
const pkgs = [];
for (const p of man.packages) {
  const dir = path.join(work, p.package.replace(/\W/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('tar', [ 'xzf', path.join(src, p.file), '-C', dir ]);
  const pj = path.join(dir, 'package/package.json');
  const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
  if (bumps[j.name]) j.version = bumps[j.name];
  for (const f of [ 'dependencies', 'peerDependencies' ]) for (const d of Object.keys(j[f] || {})) if (bumps[d]) j[f][d] = bumps[d];
  fs.writeFileSync(pj, JSON.stringify(j, null, 2) + '\n');
  if (touch.includes(p.package)) fs.writeFileSync(path.join(dir, 'package/CHANGED.txt'), 'changed\n');
  const file = `pd-editor-${j.name.split('/')[1]}-${j.version}.tgz`;
  // gzip -n and a fixed mtime: the same input gives the same tarball.
  execFileSync('sh', [ '-c', `tar --sort=name --mtime=@0 --owner=0 --group=0 -cf - -C "${dir}" package | gzip -n > "${path.join(out, file)}"` ]);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(out, file))).digest('hex');
  pkgs.push({ package: j.name, version: j.version, file, sha256 });
}
fs.writeFileSync(path.join(out, 'MANIFEST.json'), JSON.stringify({ pdEditorCommit: commit, ref, packages: pkgs }, null, 2) + '\n');
EOF
vendor=spa/vendor/pd-editor
node "$tmp/mkpack.js" "$vendor" "$tmp/packA" aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa owlps-pack-A '{"@pd-editor/wasm-link":"0.1.3"}' '[]' "$tmp/wA"
node "$tmp/mkpack.js" "$vendor" "$tmp/packB" bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb owlps-pack-B '{"@pd-editor/wasm-link":"0.1.3","@pd-editor/model":"0.1.4"}' '["@pd-editor/runtime"]' "$tmp/wB"

fail() { echo "17-update-pd-editor: $*"; exit 1; }
update() { UPDATE_PD_EDITOR_ROOT="$tmp/repo" sh "$tmp/repo/scripts/update-pd-editor.sh" "$1"; }

# Refuses a pack with a wrong sha256, and changes nothing.
cp -r "$tmp/packA" "$tmp/packBad"
echo tampered >> "$tmp/packBad/pd-editor-model-0.1.3.tgz"
snap=$(cd "$tmp/repo/spa" && find . -type f | sort | xargs sha256sum | sha256sum)
if update "$tmp/packBad" > "$tmp/bad.out" 2>&1; then fail "accepted a pack whose sha256 does not match"; fi
grep -q 'sha256 .* does not match MANIFEST.json' "$tmp/bad.out" || { cat "$tmp/bad.out"; fail "no sha256 message"; }
[ "$snap" = "$(cd "$tmp/repo/spa" && find . -type f | sort | xargs sha256sum | sha256sum)" ] || fail "a refused pack changed files"
# Refuses a pack with a missing tarball.
cp -r "$tmp/packA" "$tmp/packMissing"; rm "$tmp/packMissing/pd-editor-wasm-link-0.1.3.tgz"
if update "$tmp/packMissing" > "$tmp/miss.out" 2>&1; then fail "accepted a pack with a missing tarball"; fi
# Refuses a pack with a different set of packages.
cp -r "$tmp/packA" "$tmp/packSet"
node -e '
const fs=require("fs"),f=process.argv[1]+"/MANIFEST.json",m=JSON.parse(fs.readFileSync(f));
m.packages=m.packages.filter(p=>p.package!=="@pd-editor/pd-help");fs.writeFileSync(f,JSON.stringify(m));' "$tmp/packSet"
if update "$tmp/packSet" > "$tmp/set.out" 2>&1; then fail "accepted a pack with another set of packages"; fi

# Pack A.
update "$tmp/packA" > "$tmp/a.out" 2>&1 || { cat "$tmp/a.out"; fail "pack A failed"; }
grep -q 'owlps-pack-14) -> aaaaaaaa.* (owlps-pack-A)' "$tmp/a.out" || { cat "$tmp/a.out"; fail "commits not printed"; }
grep -q '@pd-editor/wasm-link: 0.1.2 -> 0.1.3' "$tmp/a.out" || { cat "$tmp/a.out"; fail "wasm-link change not printed"; }
[ "$(grep -c ' -> ' "$tmp/a.out")" = 2 ] || { cat "$tmp/a.out"; fail "pack A: more than the commit and wasm-link changed"; }
# Pack B (from A).
update "$tmp/packB" > "$tmp/b.out" 2>&1 || { cat "$tmp/b.out"; fail "pack B failed"; }
grep -q '@pd-editor/model: 0.1.3 -> 0.1.4' "$tmp/b.out" || { cat "$tmp/b.out"; fail "model change not printed"; }
grep -q '@pd-editor/runtime: 0.2.2 (content changed, same version)' "$tmp/b.out" || { cat "$tmp/b.out"; fail "content change not printed"; }
grep -q 'wasm-link' "$tmp/b.out" && fail "pack B reported wasm-link, which did not change between A and B"

# The result: vendored files = new MANIFEST, package.json and lock use exactly them.
node - "$tmp/repo/spa" <<'EOF'
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const spa = process.argv[2], vd = path.join(spa, 'vendor/pd-editor');
const man = JSON.parse(fs.readFileSync(path.join(vd, 'MANIFEST.json'), 'utf8'));
const bad = [];
const want = new Set(man.packages.map((p) => p.file));
for (const f of fs.readdirSync(vd)) if (f.endsWith('.tgz') && !want.has(f)) bad.push(`stale ${f}`);
const pkg = JSON.parse(fs.readFileSync(path.join(spa, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(spa, 'package-lock.json'), 'utf8'));
const used = [ ...Object.values(pkg.dependencies), ...Object.values(pkg.overrides) ].filter((v) => v.startsWith('file:vendor/pd-editor/')).map((v) => v.slice(22));
if ([ ...used ].sort().join() !== [ ...want ].sort().join()) bad.push('package.json does not use the manifest files');
for (const [ key, e ] of Object.entries(lock.packages)) {
  if (!/@pd-editor\/[^/]+$/.test(key)) continue;
  const file = e.resolved.slice(22);
  const p = man.packages.find((q) => q.file === file);
  if (!p) { bad.push(`${key} -> ${file} is not in the manifest`); continue; }
  const sri = 'sha512-' + crypto.createHash('sha512').update(fs.readFileSync(path.join(vd, file))).digest('base64');
  if (e.integrity !== sri || e.version !== p.version) bad.push(`${key}: lock version or integrity wrong`);
}
for (const [ name, v ] of Object.entries(lock.packages[''].dependencies)) if (name.startsWith('@pd-editor/') && v !== pkg.dependencies[name]) bad.push(`lock root ${name}`);
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
EOF

# The SPA installs offline from the result.
(cd "$tmp/repo/spa" && npm ci --offline --ignore-scripts --no-audit --no-fund > "$tmp/ci.out" 2>&1) || { tail -20 "$tmp/ci.out"; fail "npm ci --offline failed on the updated pack"; }
[ "$(node -p 'require(process.argv[1]).version' "$tmp/repo/spa/node_modules/@pd-editor/model/package.json")" = 0.1.4 ] || fail "installed model is not 0.1.4"

# The real repo is untouched.
after=$(cd "$repo" && cat spa/package.json spa/package-lock.json spa/vendor/pd-editor/MANIFEST.json | sha256sum)
[ "$before" = "$after" ] || fail "the real vendored pack or lock file changed"
echo "update-pd-editor: ok (two fixture packs, sha256 refusal, offline install)"
