#!/bin/sh
# The composition descriptor validator and its tests (plain Node, no dependencies, offline).
set -eu
cd "$(dirname "$0")/../../composition"
mkdir -p build
if ! npm test > build/composition.log 2>&1; then
  tail -n 80 build/composition.log
  echo "21-composition: composition tests failed (full log: composition/build/composition.log)" >&2
  exit 1
fi
grep -E "^. (tests|pass|fail) " build/composition.log
