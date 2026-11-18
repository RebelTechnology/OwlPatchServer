#!/bin/sh
# DEL1: the dev proxy to the live API is read only: GET and HEAD are forwarded, everything else is 405.
set -eu
cd "$(dirname "$0")/../../spa"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
npx vitest run test/devServer.test.js
