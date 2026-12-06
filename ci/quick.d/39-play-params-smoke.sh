#!/bin/sh
# browser check of the Play tab's knob, button and audio input drop-down (issue105, issue106).
# See test/smoke-play-params.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/smoke-play-params.sh
