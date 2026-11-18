#!/bin/sh
# DEL4 compile matrix A (a known-good patch for every compilation type, outputs validated) and C
# (failures, hostile names, 503, time-out) through the compiler service in its container, on the
# pinned OwlProgram image. Slow (about 3 minutes; the time-out case waits the service's 80 s floor):
# full gate only. The quick gate's 70-compile-cpp.sh compiles one C++ patch. Needs docker and node.
exec "$(dirname "$0")/../../compiler/test/compile-matrix.sh"
