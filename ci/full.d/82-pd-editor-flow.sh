#!/bin/sh
# The Pd editor route signed in, end to end on the Pd seed (test/seed/pd-seed.js): the built SPA in a real
# browser against the real API, a throwaway Mongo and the mock OpenID Connect provider. Signed out the route
# is read-only; signed in as the owner it opens, edits (a new box), saves, and a reload shows the edit; another
# user's patch stays read-only. Slow (starts Mongo and a browser): full gate only. Needs docker, node, python3,
# curl and agent-browser. See test/pd-editor-flow.sh (docs/pd-editor-route.md, section 4, task T7).
set -u
cd "$(dirname "$0")/../.." || exit 2
exec test/pd-editor-flow.sh
