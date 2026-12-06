#!/bin/sh
# The test server's OWL author has every profile setting filled in (issue112): the seeding script's profile and
# avatar, applied through the real API in-process, show every field on /authors and serve the avatar; and
# test/testserver-serve.sh runs the seeding after the real patches. Offline, no containers.
set -u
cd "$(dirname "$0")/../.." || exit 2
grep -q 'test/preview/seed-owl-author.js' test/testserver-serve.sh || { echo "57-testserver-owl-author: testserver-serve.sh does not seed the OWL author" >&2; exit 1; }
cd api || exit 2
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline || exit 1
mkdir -p build
if ! npx vitest run test/testserver-owl-author.test.js > build/owl-author.log 2>&1; then
  tail -n 40 build/owl-author.log
  echo "57-testserver-owl-author: the OWL author check failed" >&2
  exit 1
fi
echo "ok: the OWL author has every profile setting and an avatar"
