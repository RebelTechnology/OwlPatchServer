#!/bin/sh
# The gate: `ci/gate.sh quick` (Workers) runs every executable ci/quick.d/*.sh;
# `ci/gate.sh full` runs those, then ci/full.d/*.sh. Run from the repo root.
# Each check exits non-zero on failure and prints why. Output of each check goes to
# build/gate/<check>.log; a summary is printed at the end.
#
# Checks in ci/quick.d whose names start with 0 are setup (installs, the SPA build): they run first,
# one at a time. The other quick checks run in parallel, GATE_JOBS at a time (default 6); each uses its own
# ports, output directory and browser session, and only reads what the setup checks produced.
# Checks in ci/full.d run one at a time, after the quick ones.
set -u
tier="${1:-}"
case "$tier" in
  quick|full) ;;
  --one) ;;
  *) echo "usage: ci/gate.sh quick|full" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.." || exit 2
mkdir -p build/gate

# run_one <check>: runs one check, logs it, prints its result line; exits 1 on failure.
run_one() {
  check="$1"
  name=$(basename "$check" .sh)
  log="build/gate/$name.log"
  start=$(date +%s)
  # The agent-browser wrapper keeps one browser container per LOOP_SESSION and removes it when a smoke
  # script finishes, so each check gets a session name of its own to keep parallel checks apart.
  # Keep the suffix short: the browser fails to start when a check appends its own suffix to a long session name.
  tag="${name%%-*}$(( $(printf '%s' "$name" | cksum | cut -d' ' -f1) % 100 ))"
  if LOOP_SESSION="${LOOP_SESSION:-local}-$tag" "$check" > "$log" 2>&1; then
    echo "ok    $name ($(( $(date +%s) - start ))s)"
  else
    {
      echo "FAIL  $name ($(( $(date +%s) - start ))s), log $log:"
      tail -n 30 "$log"
    } > "build/gate/$name.fail"
    cat "build/gate/$name.fail"
    return 1
  fi
}

if [ "$tier" = "--one" ]; then
  run_one "$2"
  exit $?
fi

failed=0
gate_start=$(date +%s)
rm -f build/gate/*.fail

for check in ci/quick.d/0*.sh; do
  [ -x "$check" ] || continue
  run_one "$check" || failed=1
done

# Skip the parallel phase when setup failed: its checks would only fail on the missing setup.
if [ "$failed" = 0 ]; then
  rest=""
  for check in ci/quick.d/*.sh; do
    [ -x "$check" ] || continue
    case "$(basename "$check")" in 0*) continue ;; esac
    rest="$rest $check"
  done
  # shellcheck disable=SC2086
  printf '%s\n' $rest | xargs -P "${GATE_JOBS:-6}" -I{} sh ci/gate.sh --one {}
  # xargs exits non-zero when any check failed.
  [ $? -eq 0 ] || failed=1
fi

if [ "$tier" = full ]; then
  for check in ci/full.d/*.sh; do
    [ -x "$check" ] || continue
    run_one "$check" || failed=1
  done
fi
echo "gate $tier: $(( $(date +%s) - gate_start ))s, $([ "$failed" = 0 ] && echo passed || echo FAILED)"
exit $failed
