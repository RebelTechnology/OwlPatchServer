#!/bin/sh
# DEL2/DEL3 integrated browser flow: the real, built SPA driven in a real browser against the real
# API, a throwaway Mongo and the mock OpenID Connect provider (test/smoke-flow.sh). This is the end
# to end criterion that 60-oidc-flow.sh (which drives the API directly, with no browser) does not
# cover. Slow (starts Mongo and a browser): full gate only. Needs docker, node, python3 and
# agent-browser. See test/smoke-flow.sh for the wiring and the flow.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "80-spa-flow: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "80-spa-flow: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "80-spa-flow: python3 not found" >&2; exit 1; }
command -v agent-browser >/dev/null 2>&1 || { echo "80-spa-flow: agent-browser not found" >&2; exit 1; }
exec test/smoke-flow.sh
