#!/bin/sh
# The rack component's layout (panels top-aligned, issue88) and the keyboard Add's USB cable (issue89), in node with a
# stub DOM (test/rack-layout.mjs). Offline, about a second.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-layout.mjs
