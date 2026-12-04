#!/bin/sh
# The compiler: unit tests, then one C++ patch compiled through the HTTP service on each platform's
# pinned OwlProgram image (OWL2, then OWL3; one container at a time); checks the .syx framing and
# checksum and runs the web build. About 10 s a platform once the images are local; the first run
# pulls the OwlProgram images (about 5 GB each).
set -u
check="$(dirname "$0")/../../compiler/test/compile-check.sh"
for platform in OWL2 OWL3; do
  echo "=== $platform"
  OPL_PLATFORM=$platform "$check" || { echo "70-compile-cpp: $platform failed" >&2; exit 1; }
done
