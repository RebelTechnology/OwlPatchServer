#!/bin/sh
# Refreshes compiler/overlay from an OwlProgram checkout: the build files and sources a composition needs that the
# published toolchain image does not have yet (composition/src/build.js OVERLAY, and the Faust architecture files).
# The compiler image lays them over a private copy of /owl for each composition, never over /owl itself.
# Usage: compiler/update-overlay.sh [OwlProgram dir]   (default: the checkout beside this repository)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
owl=${1:-${OWLPROGRAM_DIR:-$here/../../OwlProgram}}
[ -f "$owl/LibSource/CompositePatch.h" ] || { echo "update-overlay: no OwlProgram with CompositePatch.h at $owl" >&2; exit 1; }
rm -rf "$here/overlay"
mkdir -p "$here/overlay"
node -e '
const { OVERLAY } = require(process.argv[1] + "/../composition/src/build.js");
const { ARCH_FILES } = require(process.argv[1] + "/../composition/src/faust.js");
console.log(OVERLAY.concat(ARCH_FILES.map((f) => "FaustSource/" + f)).join("\n"));' "$here" | while read -r rel; do
  [ -f "$owl/$rel" ] || continue
  mkdir -p "$here/overlay/$(dirname "$rel")"
  cp "$owl/$rel" "$here/overlay/$rel"
done
echo "update-overlay: $(find "$here/overlay" -type f | wc -l) files from $owl"
