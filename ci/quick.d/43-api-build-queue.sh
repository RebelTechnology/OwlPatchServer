#!/bin/sh
# The build queue, the API side: on-demand OWL3 builds (202 and one compile for concurrent requests, anonymous refused,
# busy compiler retried), platform selection naming the compiler, and the background queue (window, cap per
# night, popularity order, idle check, priority of interactive builds, never rebuilding). api/test/build-queue.test.js,
# against stub compilers on 127.0.0.1 and a fake build function. Offline, seconds.
set -eu
cd "$(dirname "$0")/../../api"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
mkdir -p build
if ! npx vitest run test/build-queue.test.js > build/api-build-queue.log 2>&1; then
  tail -n 80 build/api-build-queue.log
  echo "43-api-build-queue: tests failed (full log: api/build/api-build-queue.log)" >&2
  exit 1
fi
grep -E "Test Files|Tests " build/api-build-queue.log | sed 's/\x1b\[[0-9;]*m//g'
echo "43-api-build-queue: ok"
