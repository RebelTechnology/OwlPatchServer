#!/bin/sh
# Fixtures: manifest matches files, JSON parses, every compilation type is present,
# no file over 1 MB, and the mock server answers a manifest request and refuses POST.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/fixtures/check.js
