#!/bin/sh
# scripts/build-pdlang-wasm.sh [--cached-only] [<output-dir>]   (issue40)
# scripts/build-pdlang-wasm.sh --candidates <n>                  (issue107)
#
# Builds the in-browser pdlang compiler (pdlang.wasm and pdlang.js, pdlang built for wasm32-unknown-emscripten)
# from a pinned commit of the pdlang repo (PDLANG_COMMIT, see below), and writes it in the layout that
# docs/install.md ("Installing the in-browser compiler") says the operator copies into DATA_DIR/pdlang/:
#
#   <output-dir>/version.json                   {"version": "<pdlang commit>"}, what the SPA's Run reads
#   <output-dir>/<commit>/pdlang.wasm.gz        pdlang.wasm, gzip -9 -n (about 10 MB; 26 MB raw)
#   <output-dir>/<commit>/pdlang.wasm.br        pdlang.wasm, brotli quality 11, window 24 (about 7 MB)
#   <output-dir>/<commit>/pdlang.js             the Emscripten factory, as is
#   <output-dir>/<commit>/SHA256SUMS            sha256 of the three files above (sha256sum -c)
#
# <output-dir> defaults to build/pdlang in this repo and must not exist or be empty. The pdlang repo is read only:
# the build clones the commit into scratch ($WORK/wasmc/pdlang-src) and runs the commit's own
# research/wasm-compiler/build.sh there (in pdlang's container, pdlang-ci:c32 and pdlang-wasmc:spike). Nothing is
# ever built in the pdlang worktree.
#
# The build takes about 15 minutes and 5 GB (LLVM's libraries for wasm32, then cargo) the first time, a few minutes
# for a later commit (LLVM is reused). The result is cached outside the work tree, keyed by the pdlang commit:
#   $PDLANG_WASM_CACHE/<commit>/{pdlang.js,pdlang.wasm,VERSION,build.log}      about 26 MB per commit
#   $PDLANG_WASM_WORK                                                          the build tree, kept for LLVM
# so a run for a commit already built only compresses and installs (seconds).
#
# Options and environment:
#   --candidates <n>       print the n newest commits of PDLANG_BRANCH, newest first, one per line, and exit: bin/testserver
#                          builds the first, and the next one when that does not build (docs/testserver.md)
#   --cached-only          never build: exit 77 when the cache has no artefact for the newest commit
#   PDLANG_REPO            the pdlang clone to read (default /home/klamart/workplace/pdlang-10km/central/pdlang,
#                          or $LOOP_ROOT/../pdlang-10km/central/pdlang when that exists)
#   PDLANG_COMMIT          the pdlang commit to build. Default: the pin below (issue83). "tip" builds the tip of
#                          PDLANG_BRANCH instead.
#   PDLANG_BRANCH          the branch whose tip is built with PDLANG_COMMIT=tip (default pdlang-loop)
#   PDLANG_WASM_CACHE      the artefact cache (default ${XDG_CACHE_HOME:-~/.cache}/opl/pdlang-wasm)
#   PDLANG_WASM_WORK       the build tree (default ${TMPDIR:-/tmp}/opl-pdlang-wasm-work): under TMPDIR because
#                          pdlang's ci/container.sh bind-mounts it
#   PDLANG_WASM_PATCH      the source patch to apply (default scripts/pdlang-wasm.patch in this repo, the commit's own
#                          research/wasm-compiler/pdlang-wasm.patch refreshed for the pin; issue85)
#   PDLANG_WASM_BUILDER    TESTING: a command run instead of the docker build, as `$PDLANG_WASM_BUILDER <source
#                          tree> <dir>`; it must write pdlang.js and pdlang.wasm into <dir>. test/pdlang-wasm-script.sh
#                          uses it to check this script without a 15 minute build.
#   WASMC_JOBS             parallel make jobs for LLVM (default 8)
# Needs git, gzip, sha256sum, node (zlib writes the .br), and for a real build docker, the image pdlang-ci:c32
# (build it from pdlang's ci/Dockerfile via ci/container.sh) and network for the first build (LLVM source, CMake,
# Rust's emscripten std, crates; the downloads are sha256-checked by pdlang's build.sh).
# Exit: 0 written, 1 build failed, 2 usage or a missing prerequisite, 77 (--cached-only) not cached.
# SPDX-License-Identifier: GPL-3.0-or-later
set -eu
# The pinned pdlang commit (issue83, issue85): a pdlang-loop commit that scripts/pdlang-wasm.patch applies to. That
# patch is pdlang's research/wasm-compiler/pdlang-wasm.patch, refreshed for fc569d17 (the copy in pdlang stopped
# applying at 2b583a05) and carried here because the pdlang repo is read only for this loop. Move the pin to a newer
# commit only after `git apply --check scripts/pdlang-wasm.patch` passes there (or refresh the patch).
PINNED_COMMIT=fc569d1727be1e826b43b7952ec6db9f4f791771
here=$(cd "$(dirname "$0")/.." && pwd -P)
say() { echo "build-pdlang-wasm: $*"; }
die() { echo "build-pdlang-wasm: $*" >&2; exit "${2:-2}"; }

cached_only=0
candidates=
if [ "${1:-}" = "--candidates" ]; then
  candidates=${2:-}
  case "$candidates" in ''|*[!0-9]*) die "usage: scripts/build-pdlang-wasm.sh --candidates <n>" ;; esac
  [ $# -eq 2 ] || die "usage: scripts/build-pdlang-wasm.sh --candidates <n>"
  set --
fi
if [ "${1:-}" = "--cached-only" ]; then cached_only=1; shift; fi
[ $# -le 1 ] || die "usage: scripts/build-pdlang-wasm.sh [--cached-only] [<output-dir>]"
out=${1:-$here/build/pdlang}
if [ -z "$candidates" ] && [ -e "$out" ] && [ -n "$(ls -A "$out" 2>/dev/null)" ]; then die "$out is not empty"; fi

for tool in git gzip sha256sum node; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool not found"
done

repo=${PDLANG_REPO:-}
if [ -z "$repo" ]; then
  for t in ${LOOP_ROOT:+"$LOOP_ROOT/../../pdlang-10km/central/pdlang"} /home/klamart/workplace/pdlang-10km/central/pdlang; do
    if [ -d "$t" ]; then repo=$t; break; fi
  done
fi
[ -n "$repo" ] && [ -d "$repo" ] || die "no pdlang clone found (set PDLANG_REPO)"
branch=${PDLANG_BRANCH:-pdlang-loop}
if [ -n "$candidates" ]; then
  git -C "$repo" rev-parse --verify -q "refs/heads/$branch^{commit}" >/dev/null || die "$repo has no branch $branch"
  git -C "$repo" rev-list --max-count="$candidates" "refs/heads/$branch"
  exit 0
fi
want=${PDLANG_COMMIT:-$PINNED_COMMIT}
if [ "$want" = tip ]; then
  commit=$(git -C "$repo" rev-parse --verify -q "refs/heads/$branch^{commit}") || die "$repo has no branch $branch"
else
  commit=$(git -C "$repo" rev-parse --verify -q "$want^{commit}") || die "$repo has no commit $want"
fi
case "$commit" in *[!0-9a-f]*|"") die "unexpected commit '$commit'" 1 ;; esac
[ "${#commit}" -eq 40 ] || die "unexpected commit '$commit'" 1

cache=${PDLANG_WASM_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/opl/pdlang-wasm}
work=${PDLANG_WASM_WORK:-${TMPDIR:-/tmp}/opl-pdlang-wasm-work}
entry=$cache/$commit

is_cached() {
  [ -f "$entry/pdlang.js" ] && [ -f "$entry/pdlang.wasm" ] && [ -f "$entry/VERSION" ] &&
    [ "$(cat "$entry/VERSION")" = "$commit" ]
}

build() {
  mkdir -p "$cache" "$work"
  # One build at a time per cache: a second caller waits here, then finds the artefact.
  exec 9> "$cache/.lock"
  if command -v flock >/dev/null 2>&1 && ! flock -n 9; then
    say "another build holds $cache/.lock; waiting" >&2
    flock 9
  fi
  if is_cached; then return 0; fi

  src=$work/wasmc/pdlang-src
  rm -rf "$src"
  mkdir -p "$(dirname "$src")"
  # A clone checked out at the commit, not `git archive`: pdlang names its commit from `git rev-parse HEAD`, and
  # `pdlang --version` prints it. A full clone (no alternates): the container mounts only the tree.
  git clone -q --no-checkout "$repo" "$src"
  git -C "$src" checkout -q --detach "$commit"
  tmp=$cache/.$commit.tmp.$$
  rm -rf "$tmp"
  mkdir -p "$tmp"
  log=$work/build-$commit.log
  t0=$(date +%s)
  status=0
  if [ -n "${PDLANG_WASM_BUILDER:-}" ]; then
    say "building pdlang $commit with PDLANG_WASM_BUILDER (testing)"
    # shellcheck disable=SC2086
    $PDLANG_WASM_BUILDER "$src" "$tmp" > "$log" 2>&1 || status=$?
  else
    command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || die "docker is not available"
    bs=$src/research/wasm-compiler/build.sh
    [ -f "$bs" ] || die "pdlang $commit has no research/wasm-compiler/build.sh"
    wpatch=${PDLANG_WASM_PATCH:-$here/scripts/pdlang-wasm.patch}
    say "building pdlang $commit from $repo (about 15 minutes on a first build); log $log"
    hvcc=$work/no-hvcc # pdlang's container.sh insists on it; the wasm build does not use hvcc
    mkdir -p "$hvcc"
    {
      # The patch is part of every wasm build of that commit: its files are marked unchanged so that the version
      # names the commit, not "<commit>, dirty".
      (cd "$src" && git apply --check "$wpatch" && git apply "$wpatch" &&
        git diff --name-only -z | xargs -0 -r git update-index --assume-unchanged) &&
        SCRATCH_DIR=$work sh "$bs" fetch &&
        SCRATCH_DIR=$work sh "$bs" image &&
        (cd "$src" && SCRATCH_DIR=$work PDLANG_HVCC_SRC=$hvcc PDLANG_IMAGE=pdlang-wasmc:spike PDLANG_REFCACHE=off \
          WASMC_JOBS="${WASMC_JOBS:-8}" ci/container.sh run sh research/wasm-compiler/build.sh llvm) &&
        (cd "$src" && SCRATCH_DIR=$work PDLANG_HVCC_SRC=$hvcc PDLANG_IMAGE=pdlang-wasmc:spike PDLANG_REFCACHE=off \
          ci/container.sh run sh research/wasm-compiler/build.sh pdlang) &&
        cp "$work/wasmc/out/pdlang.js" "$work/wasmc/out/pdlang.wasm" "$tmp/"
    } > "$log" 2>&1 || status=$?
  fi
  secs=$(($(date +%s) - t0))
  if [ "$status" -eq 0 ] && { [ ! -s "$tmp/pdlang.js" ] || [ ! -s "$tmp/pdlang.wasm" ]; }; then
    echo "the build wrote no pdlang.js and pdlang.wasm" >> "$log"
    status=1
  fi
  if [ "$status" -ne 0 ]; then
    echo "build-pdlang-wasm: the build failed (exit $status, ${secs} s); the last lines of $log:" >&2
    tail -n 20 "$log" | sed 's/^/  /' >&2
    rm -rf "$tmp"
    exit 1
  fi
  echo "$commit" > "$tmp/VERSION"
  echo "build: ${secs} s" >> "$log"
  cp "$log" "$tmp/build.log"
  rm -rf "$entry"
  mv "$tmp" "$entry"
  say "built in ${secs} s, cached in $entry"
}

if is_cached; then
  say "pdlang $commit is cached in $entry"
elif [ "$cached_only" = 1 ]; then
  echo "build-pdlang-wasm: no artefact for pdlang $commit in $cache (run scripts/build-pdlang-wasm.sh)" >&2
  exit 77
else
  build
fi

# ---- the install layout
dir=$out/$commit
mkdir -p "$dir"
gzip -9 -n -c "$entry/pdlang.wasm" > "$dir/pdlang.wasm.gz"
gzip -t "$dir/pdlang.wasm.gz"
# zlib's brotli at quality 11, window 24, checked to unpack to the input
node -e '
const fs = require("fs"), zlib = require("zlib");
const [ src, dst ] = process.argv.slice(1);
const raw = fs.readFileSync(src);
const c = zlib.constants;
const br = zlib.brotliCompressSync(raw, { params: {
  [c.BROTLI_PARAM_QUALITY]: 11, [c.BROTLI_PARAM_LGWIN]: 24, [c.BROTLI_PARAM_SIZE_HINT]: raw.length } });
if (!zlib.brotliDecompressSync(br).equals(raw)) { console.error("build-pdlang-wasm: the .br does not unpack to " + src); process.exit(1); }
fs.writeFileSync(dst, br);
' "$entry/pdlang.wasm" "$dir/pdlang.wasm.br"
cp "$entry/pdlang.js" "$dir/pdlang.js"
(cd "$dir" && sha256sum pdlang.wasm.gz pdlang.wasm.br pdlang.js) > "$dir/SHA256SUMS"
printf '{"version": "%s"}\n' "$commit" > "$out/version.json"
chmod a+rX "$out" "$dir"
chmod a+r "$out/version.json" "$dir/pdlang.wasm.gz" "$dir/pdlang.wasm.br" "$dir/pdlang.js" "$dir/SHA256SUMS"

size() { wc -c < "$1" | tr -d ' '; }
say "pdlang $commit in $out"
say "pdlang.wasm $(size "$entry/pdlang.wasm") B, .gz $(size "$dir/pdlang.wasm.gz") B, .br $(size "$dir/pdlang.wasm.br") B"
