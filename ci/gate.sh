#!/bin/sh
# The loop's gate: `ci/gate.sh quick` (Workers) runs every executable ci/quick.d/*.sh;
# `ci/gate.sh full` (Curator) runs those, then ci/full.d/*.sh. Run from the repo root.
# Each check exits non-zero on failure and prints why. Output of each check goes to
# build/gate/<check>.log; a summary is printed at the end.
set -u
tier="${1:-}"
case "$tier" in
  quick) dirs="ci/quick.d" ;;
  full) dirs="ci/quick.d ci/full.d" ;;
  *) echo "usage: ci/gate.sh quick|full" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.." || exit 2
mkdir -p build/gate
failed=0
for d in $dirs; do
  for check in "$d"/*.sh; do
    [ -x "$check" ] || continue
    name=$(basename "$check" .sh)
    log="build/gate/$name.log"
    start=$(date +%s)
    if "$check" > "$log" 2>&1; then
      echo "ok    $name ($(( $(date +%s) - start ))s)"
    else
      echo "FAIL  $name ($(( $(date +%s) - start ))s), log $log:"
      tail -n 30 "$log"
      failed=1
    fi
  done
done
exit $failed
