#!/bin/sh
# The rack's LFO (an out for each shape, smooth random, older cables, tap tempo) and keyboard (one USB-C MIDI socket, the default
# velocity curve, the header meter) modules, in node with the real worklet and the component over a stub DOM
# (test/rack-modules.mjs). Offline, a few seconds.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-modules.mjs
