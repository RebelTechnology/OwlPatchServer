#!/bin/sh
# Functional UI coverage on MIGRATED LIVE DATA (operator answer to ESC5, part 1b): the real, built SPA driven in
# a real browser against the full production compose stack (web, api, compiler, mongo) with the mock OIDC
# provider, seeded by migrating the operator's live-data subset (ESC4). Proves end to end through the UI the five
# functions that the synthetic lifecycle flow (ci/full.d/80) and the API-level compiler tests (72, 71/73/74) do
# not cover together: create+add-source+compile in the create UI, search, download (with downloadCount), tag
# filter, and sort order on real data. See test/func-migrated.sh for the wiring and the assertions.
#
# SKIPs (exit 0) when the live-data subset is not on this host, like ci/full.d/92-parity-real.sh. Slow (images, a
# compile, a browser): full gate only. Needs docker, node, python3 and agent-browser.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "81-func-migrated: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "81-func-migrated: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "81-func-migrated: python3 not found" >&2; exit 1; }
command -v agent-browser >/dev/null 2>&1 || { echo "81-func-migrated: agent-browser not found" >&2; exit 1; }
exec test/func-migrated.sh
