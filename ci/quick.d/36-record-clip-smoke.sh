#!/bin/sh
# browser smoke of the record a clip (DEL15) against the fixture mock.
# See test/smoke-record-clip.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/smoke-record-clip.sh
