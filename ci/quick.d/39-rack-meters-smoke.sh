#!/bin/sh
# the Rack's level meters in a browser: green up to the threshold, coloured only above it.
# See test/smoke-rack-meters.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/smoke-rack-meters.sh
