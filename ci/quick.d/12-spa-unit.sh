#!/bin/sh
# The SPA's unit tests (Vitest).
set -eu
cd "$(dirname "$0")/../../spa"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
npm test
