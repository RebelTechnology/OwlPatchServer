#!/bin/sh
# browser smoke of the built SPA against the synthetic fixtures: the patch lists, a patch
# page with every tab, the web audio preview, the sources, the Pd editor route
# (/patch/<seoName>/editor mounts the editor), the device page and the dev server,
# with no page or console errors and the expected counts. See test/smoke-spa.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
# 05-spa-build.sh builds spa/dist first; build here when this check runs alone.
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/smoke-spa.sh
