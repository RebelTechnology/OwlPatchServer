#!/bin/sh
# Installs the API's dependencies once, before the checks that run in parallel and use them.
set -eu
cd "$(dirname "$0")/../../api"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
echo "api dependencies installed"
