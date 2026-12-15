#!/bin/sh
# scripts/build-pdlang-wasm.sh with the 15 minute build stubbed: newest commit of the branch, cache by commit,
# install layout (version.json, <commit>/{pdlang.wasm.gz,pdlang.wasm.br,pdlang.js,SHA256SUMS}), failure and
# --cached-only exits. The real build is ci/full.d/76-pdlang-wasm-build.sh.
set -eu
cd "$(dirname "$0")/../.."
exec sh test/pdlang-wasm-script.sh
