#!/bin/sh
# visual-regression check. The built SPA, served on the synthetic fixtures, must
# look unchanged across the dependency upgrades: /patches/latest, a patch page's Source,
# Emulate (preview) and Device tabs, the device page and the Pd editor route, compared against the committed
# baseline in test/visual-baseline/ with a small per-pixel tolerance. Fails with which view
# differs and writes the diff image to test/out/visual/. See test/visual.sh.
set -eu
cd "$(dirname "$0")/../.."
command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 1; }
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
# 05-spa-build.sh builds spa/dist first; build here when this check runs alone.
[ -s spa/dist/index.html ] || (cd spa && npm run build)
exec test/visual.sh
