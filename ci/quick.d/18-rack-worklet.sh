#!/bin/sh
# The Rack page's node check: the vendored rack worklet plays the synthetic set's real web builds through a
# player -> Gain -> Button -> speaker row (finite, not silent, the controls and the button heard), and the
# page's library catalogue maps their details to the parameters the builds register (test/rack-worklet.mjs;
# owl-gen-patches docs/rack-library.md section 9, D193). Node only, offline, about a second.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-worklet.mjs
