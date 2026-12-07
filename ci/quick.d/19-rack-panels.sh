#!/bin/sh
# The rack's headers and module panels: three header rows of one height in every device and module, the device menu
# on the title, the header pickers (a selector: mouse and keyboard), the LFO's outs and tap button, the Player, Speaker and LFO faders over their meters, in node with the
# real worklet and the component over a stub DOM (test/rack-panels.mjs). Offline, a few seconds.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-panels.mjs
