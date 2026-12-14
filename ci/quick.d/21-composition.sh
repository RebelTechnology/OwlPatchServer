#!/bin/sh
# The composition descriptor validator, the composition compiler's generator and refusals, and its host-side
# checks: the generated host built natively with OwlProgram's real Patch code, two chained patches against the
# same two patches one after the other, and no copy between boxes. OwlProgram's own tests of the host
# (CompositePatch) run too. Plain Node and g++, offline, no docker. The compile and build checks are
# ci/full.d/78-composition-build.sh.
# OwlProgram is the checkout beside this repository, or OWLPROGRAM_DIR.
set -eu
cd "$(dirname "$0")/../.."
root=$PWD
owl=${OWLPROGRAM_DIR:-$root/../OwlProgram}
if [ ! -f "$owl/LibSource/CompositePatch.h" ]; then
  echo "21-composition: no OwlProgram with LibSource/CompositePatch.h at $owl (set OWLPROGRAM_DIR)" >&2
  exit 1
fi
command -v g++ >/dev/null 2>&1 || { echo "21-composition: g++ not found" >&2; exit 1; }
export OWLPROGRAM_DIR=$owl

cd composition
mkdir -p build
if ! npm test > build/composition.log 2>&1; then
  tail -n 80 build/composition.log
  echo "21-composition: composition tests failed (full log: composition/build/composition.log)" >&2
  exit 1
fi
grep -E "^. (tests|pass|fail|skipped) " build/composition.log
if ! grep -q "^. skipped 0" build/composition.log; then
  echo "21-composition: some composition tests were skipped" >&2
  exit 1
fi

if ! make -C "$owl" BUILD="$root/build/composition-owlprogram" patchcontrolstest compositepatchtest > build/owlprogram-tests.log 2>&1; then
  tail -n 30 build/owlprogram-tests.log
  echo "21-composition: OwlProgram's host-side tests failed (log: composition/build/owlprogram-tests.log)" >&2
  exit 1
fi
grep -c PASSED build/owlprogram-tests.log | sed 's/$/ OwlProgram host-side tests passed/'
