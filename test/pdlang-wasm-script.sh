#!/bin/sh
# Checks scripts/build-pdlang-wasm.sh with the docker build stubbed (PDLANG_WASM_BUILDER): the newest commit of the
# branch is built from a clone (never in the repo read), cached by commit, and written in the install layout.
set -eu
cd "$(dirname "$0")/.."
root=$(pwd -P)
t=$root/build/pdlang-wasm-script
rm -rf "$t"
mkdir -p "$t"
trap 'rm -rf "$t"' EXIT
fail() { echo "pdlang-wasm-script: $*" >&2; exit 1; }
S=scripts/build-pdlang-wasm.sh

repo=$t/pdlang
git init -q -b pdlang-loop "$repo"
git -C "$repo" config user.email t@example.org
git -C "$repo" config user.name t
echo one > "$repo/f"; git -C "$repo" add f; git -C "$repo" commit -q -m one
c1=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" branch other

# The stub builder: writes a fake pdlang.js and pdlang.wasm named after the tree's commit, and counts its runs.
cat > "$t/builder.sh" <<EOF
#!/bin/sh
set -eu
[ -d "\$1/.git" ] || { echo "the source tree is not a clone" >&2; exit 1; }
[ "\$1" != "$repo" ] || { echo "built in the pdlang repo itself" >&2; exit 1; }
echo run >> "$t/runs"
head -c 200000 /dev/zero > "\$2/pdlang.wasm"
git -C "\$1" rev-parse HEAD >> "\$2/pdlang.wasm"
echo "// factory" > "\$2/pdlang.js"
EOF
chmod +x "$t/builder.sh"
export PDLANG_COMMIT=tip PDLANG_REPO=$repo PDLANG_WASM_CACHE=$t/cache PDLANG_WASM_WORK=$t/work PDLANG_WASM_BUILDER=$t/builder.sh
before=$(git -C "$repo" status --porcelain | wc -l)

# --candidates: the newest commits of the branch, newest first (issue107)
echo two > "$repo/f"; git -C "$repo" commit -q -am two
c2=$(git -C "$repo" rev-parse HEAD)
[ "$(sh $S --candidates 5)" = "$c2
$c1" ] || fail "--candidates 5 is not the commits newest first"
[ "$(sh $S --candidates 1)" = "$c2" ] || fail "--candidates 1 is not the tip"
git -C "$repo" reset -q --hard "$c1"

# --cached-only on an empty cache: 77, and no output written
st=0; sh $S --cached-only "$t/o0" >/dev/null 2>&1 || st=$?
[ "$st" -eq 77 ] || fail "--cached-only with an empty cache exited $st, not 77"
[ ! -e "$t/o0" ] || fail "--cached-only wrote output"

check_layout() { # dir commit
  d=$1/$2
  [ "$(cat "$1/version.json")" = "{\"version\": \"$2\"}" ] || fail "version.json is wrong in $1"
  for f in pdlang.wasm.gz pdlang.wasm.br pdlang.js SHA256SUMS; do [ -s "$d/$f" ] || fail "$d/$f missing"; done
  (cd "$d" && sha256sum -c SHA256SUMS >/dev/null) || fail "SHA256SUMS does not verify in $d"
  gzip -dc "$d/pdlang.wasm.gz" > "$t/raw.gz"
  node -e 'const z=require("zlib"),fs=require("fs");process.stdout.write(z.brotliDecompressSync(fs.readFileSync(process.argv[1])))' "$d/pdlang.wasm.br" > "$t/raw.br"
  cmp -s "$t/raw.gz" "$t/raw.br" || fail ".gz and .br differ"
  tail -c 60 "$t/raw.gz" | grep -q "$2" || fail "pdlang.wasm is not the build of $2"
}

sh $S "$t/o1" >/dev/null || fail "build for $c1 failed"
check_layout "$t/o1" "$c1"
[ "$(wc -l < "$t/runs")" -eq 1 ] || fail "the first run did not build once"
[ -f "$t/cache/$c1/VERSION" ] || fail "no cache entry for $c1"

# same commit: cached, no second build; --cached-only works now
sh $S "$t/o2" >/dev/null || fail "cached run failed"
sh $S --cached-only "$t/o3" >/dev/null || fail "--cached-only failed with a cache"
check_layout "$t/o2" "$c1"
[ "$(wc -l < "$t/runs")" -eq 1 ] || fail "a cached commit was built again"

# a non-empty output directory is refused
st=0; sh $S "$t/o2" >/dev/null 2>&1 || st=$?
[ "$st" -eq 2 ] || fail "a non-empty output dir exited $st, not 2"

# a new commit on the branch is the one built; a commit on another branch is not
git -C "$repo" checkout -q other
echo x > "$repo/g"; git -C "$repo" add g; git -C "$repo" commit -q -m other
git -C "$repo" checkout -q pdlang-loop
echo two > "$repo/f"; git -C "$repo" commit -q -am two
c2=$(git -C "$repo" rev-parse HEAD)
sh $S "$t/o4" >/dev/null || fail "build for $c2 failed"
check_layout "$t/o4" "$c2"
[ "$(wc -l < "$t/runs")" -eq 2 ] || fail "the new commit was not built exactly once"
[ ! -e "$t/o4/$c1" ] || fail "the old commit is in the new output"

# a failing build: exit 1, nothing cached
echo three > "$repo/f"; git -C "$repo" commit -q -am three
c3=$(git -C "$repo" rev-parse HEAD)
printf '#!/bin/sh\nexit 3\n' > "$t/bad.sh"; chmod +x "$t/bad.sh"
st=0; PDLANG_WASM_BUILDER=$t/bad.sh sh $S "$t/o5" >/dev/null 2>&1 || st=$?
[ "$st" -eq 1 ] || fail "a failing build exited $st, not 1"
[ ! -e "$t/cache/$c3" ] || fail "a failed build was cached"

[ "$(git -C "$repo" status --porcelain | wc -l)" -eq "$before" ] || fail "the pdlang repo was changed"
echo "pdlang-wasm-script ok"
