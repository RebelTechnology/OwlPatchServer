#!/bin/sh
# Building a saved composition, the API side: api/test/composition-build.test.js runs the real app in-process against a
# stand-in compiler: the sources gathered from the library for each box, the request (the descriptor and those
# sources only), the stored patch and builds, a box without source named in the error, a language that cannot be
# composed, OWL3, a busy compiler. Offline, seconds. The real compiler is ci/full.d/78-composition-build.sh.
set -eu
cd "$(dirname "$0")/../../api"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
mkdir -p build
if ! npx vitest run test/composition-build.test.js > build/composition-build.log 2>&1; then
  tail -n 80 build/composition-build.log
  echo "45-api-composition-build: tests failed (full log: api/build/composition-build.log)" >&2
  exit 1
fi
grep -E "Test Files|Tests " build/composition-build.log | sed 's/\x1b\[[0-9;]*m//g'
echo "45-api-composition-build: ok"
