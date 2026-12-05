#!/bin/sh
# The Rack page in a real browser against a local stack (DEL8; owl-gen-patches docs/rack-library.md section
# 9): builds the SPA, brings up the preview stack (test/preview-stack.sh: Mongo, the API, the real compiler
# with no network and the single-origin front door, every port on 127.0.0.1; its six patches compiled at
# startup), runs test/rack-browser.mjs in headless Chrome against it (search, Add two patches, a device per
# module, Play: finite and not silent, the link), and tears the stack down, also on failure.
# Needs docker, node, python3 and a Chrome (Playwright's Chrome for Testing in ~/.cache/ms-playwright, or
# CHROME=<path>). About a minute. Not in the quick gate (it compiles six patches): run it by hand,
#   OPL_SESSION=<name> test/rack-browser.sh
# Results: build/rack-browser/ (results.json, the screenshots, the stack's logs).
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
PREVIEW_NAME="$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-rack"
PREVIEW_OUT=build/rack-browser/stack
. "$ROOT/test/preview-stack.sh"
trap 'preview_stack_cleanup' EXIT
trap 'exit 130' INT TERM

echo "== building the SPA"
mkdir -p build
(cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) > build/rack-browser-spa.log 2>&1 \
  || { tail -n 30 build/rack-browser-spa.log; echo "SPA build failed"; exit 1; }
preview_stack_prepare || exit 1
preview_stack_backends || exit 1

ws=""
node -e 'process.exit(typeof WebSocket === "function" ? 0 : 1)' 2>/dev/null || ws="--experimental-websocket"
node $ws test/rack-browser.mjs "$SITE" build/rack-browser
