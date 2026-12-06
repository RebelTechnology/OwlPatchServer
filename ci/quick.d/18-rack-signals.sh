#!/bin/sh
# The Rack page's signal path in node: gate inputs press the buttons they are numbered after (patch and panel), gate
# to CV and CV to gate with their thresholds, audio to and from control signals (test/rack-signals.mjs). Offline,
# about a second.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }
exec node test/rack-signals.mjs
