#!/bin/sh
# The rack's meter colours, device order and default, the Generic device's selection highlights and the encoder
# assignment highlights, in node with a stub DOM (test/rack-ui.mjs). Offline, about a second.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-ui.mjs
