#!/bin/sh
# the Play tab meter and RACK button layout.
# See test/smoke-play-layout.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/smoke-play-layout.sh
