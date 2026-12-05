#!/bin/sh
# The real in-browser pdlang build (issue40): scripts/build-pdlang-wasm.sh builds the pinned pdlang commit (issue83)
# (about 15 minutes the first time, seconds when cached) and the layout verifies. Skips with a message when the
# pdlang clone, docker or the pdlang-ci:c32 image is missing and nothing is cached.
set -eu
cd "$(dirname "$0")/../.."
out=build/pdlang-full
rm -rf "$out"
trap 'rm -rf "$out"' EXIT
st=0
sh scripts/build-pdlang-wasm.sh --cached-only "$out" >/dev/null 2>&1 || st=$?
if [ "$st" -eq 77 ]; then
  if ! { command -v docker >/dev/null 2>&1 && docker image inspect pdlang-ci:c32 >/dev/null 2>&1; }; then
    echo "76-pdlang-wasm-build: skipped: no cached artefact and no docker image pdlang-ci:c32"; exit 0
  fi
  sh scripts/build-pdlang-wasm.sh "$out"
elif [ "$st" -eq 0 ]; then
  rm -rf "$out"; sh scripts/build-pdlang-wasm.sh "$out" >/dev/null
else
  sh scripts/build-pdlang-wasm.sh "$out"
fi
c=$(sed -n 's/.*"version": "\([0-9a-f]*\)".*/\1/p' "$out/version.json")
(cd "$out/$c" && sha256sum -c SHA256SUMS)
gzip -dc "$out/$c/pdlang.wasm.gz" | head -c 4 | od -An -c | grep -q '\\0   a   s   m' || { echo "pdlang.wasm is not wasm" >&2; exit 1; }
echo "76-pdlang-wasm-build ok ($c)"
