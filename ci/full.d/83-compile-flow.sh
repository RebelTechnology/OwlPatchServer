#!/bin/sh
# Create, compile and edit a patch through the pages, with the real compiler: the real, built SPA driven in a
# real browser against the real API, a throwaway Mongo, the real compiler container and the mock OIDC provider
# (test/compile-flow.sh). Unlike ci/full.d/81-func-migrated.sh it needs no live data, so it always runs: it
# fails when saving, compiling or the rebuild after an edit is broken. Slow (images, two compiles, a browser):
# full gate only. Needs docker, node, python3, curl and agent-browser.
set -u
cd "$(dirname "$0")/../.." || exit 2
for tool in docker node python3 curl agent-browser; do
  command -v "$tool" >/dev/null 2>&1 || { echo "83-compile-flow: $tool not found" >&2; exit 1; }
done
exec test/compile-flow.sh
