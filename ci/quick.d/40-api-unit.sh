#!/bin/sh
# The API's unit tests (Vitest): the real Express app in-process against an
# in-memory database and a fake WordPress. Offline, no containers.
set -eu
cd "$(dirname "$0")/../../api"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
mkdir -p build
if ! npm test -- --silent > build/api-unit.log 2>&1; then
  tail -n 80 build/api-unit.log
  echo "40-api-unit: API tests failed (full log: api/build/api-unit.log)" >&2
  exit 1
fi
grep -E "Test Files|Tests " build/api-unit.log | sed 's/\x1b\[[0-9;]*m//g'
