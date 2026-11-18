#!/bin/sh
# The compiler (DEL4, PH3): unit tests, then one C++ patch compiled through the HTTP service on the
# pinned OwlProgram image; checks the .syx framing and checksum and runs the web build.
# About 10 s once the images are local; the first run pulls the OwlProgram image (about 5 GB).
exec "$(dirname "$0")/../../compiler/test/compile-check.sh"
