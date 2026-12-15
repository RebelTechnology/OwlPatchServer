#!/bin/sh
# compile matrices A (a known-good patch per compilation type) and B (real library patches) on the OWL3
# compiler (compiler/image.conf: the local v24.2 hvcc-fix image), validated as on OWL2 (71 and 74 run them on OWL2, and
# matrix C, which does not depend on the platform). One container, no network, removed on exit; about
# 2 minutes. Needs docker and node.
OPL_PLATFORM=OWL3 exec "$(dirname "$0")/../../compiler/test/compile-matrix.sh" AB
