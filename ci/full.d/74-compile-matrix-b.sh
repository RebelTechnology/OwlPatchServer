#!/bin/sh
# DEL4 compile matrix B: about 20 real library patches from the GitHub repositories the library
# links to (compiler/test/fixtures/B/, sources and commits in its README), every compilation type
# that has public patches, through the compiler service in one container (no network, removed on
# exit). Outputs validated as matrix A: well-formed .syx, a web build that loads, shows its
# parameters and makes sound in the Node VM, a Heavy zip with c/HvHeavy.cpp. Patches that cannot
# build for a reason of their own are excluded in fixtures/B/patches.json and must still fail
# the way it records. About 2 minutes: full gate only. Needs docker and node.
exec "$(dirname "$0")/../../compiler/test/compile-matrix.sh" B
