#!/bin/sh
# The composition editor is off by default: the API answers 404 to every /compositions route, and the SPA has no
# /compose route and no Compose link. The same code with COMPOSITION_ENABLED set is covered by the composition
# checks (api/test/compositions.test.js, 32-composition-editor-smoke). Offline, seconds.
set -eu
cd "$(dirname "$0")/../.."
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline)
[ -d spa/node_modules ] || (cd spa && npm ci --no-audit --no-fund --prefer-offline)
mkdir -p build
(cd api && npx vitest run test/composition-off.test.js) > build/composition-hidden-api.log 2>&1 || {
  tail -n 40 build/composition-hidden-api.log
  echo "46-composition-hidden: the API serves /compositions by default" >&2; exit 1; }
(cd spa && npx vitest run src/routes.spec.js src/containers/NavBar) > build/composition-hidden-spa.log 2>&1 || {
  tail -n 40 build/composition-hidden-spa.log
  echo "46-composition-hidden: the SPA shows the composition editor by default" >&2; exit 1; }
echo "46-composition-hidden: ok"
