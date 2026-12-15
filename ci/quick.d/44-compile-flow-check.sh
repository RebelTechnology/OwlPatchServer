#!/bin/sh
# The create/compile/edit browser check (test/compile-flow.sh, run by ci/full.d/83-compile-flow.sh) must stay a
# real check: valid shell, wired into the full gate, never skipping, and still asserting each step that can break
# (save, compile, rebuild after an edit) and the page and console errors. The run itself is in the full gate.
set -u
cd "$(dirname "$0")/../.." || exit 2
flow=test/compile-flow.sh
wrapper=ci/full.d/83-compile-flow.sh
bad=0
no() { echo "44-compile-flow-check: $*" >&2; bad=1; }

for f in "$flow" "$wrapper"; do
  [ -x "$f" ] || no "$f is not executable"
  sh -n "$f" || no "$f has a syntax error"
done
grep -q 'test/compile-flow.sh' "$wrapper" || no "$wrapper does not run $flow"
grep -qi 'skip' "$flow" "$wrapper" && no "the check must not skip"
grep -q '^exit 0' "$flow" "$wrapper" && no "the check must not exit early with success"

# Each assertion that makes the check fail when that part of the flow breaks.
for pat in \
  'Save and Compile' \
  'did not succeed' \
  'sysExAvailable' \
  'jsAvailable' \
  'the build time did not move on' \
  'the device build is the same after the edit' \
  'the web build is the same after the edit' \
  'syx.js' \
  'webjs.js' \
  'check_errors' \
  'ab errors' \
  "ab console"; do
  grep -qF -- "$pat" "$flow" || no "$flow no longer checks: $pat"
done
# A failed assertion must fail the run.
grep -q 'exit "\$status"' "$flow" || no "$flow does not exit with its status"
# One compile container.
[ "$(grep -c 'docker run' "$flow" | tr -d ' ')" = "2" ] || no "$flow starts an unexpected number of containers (compiler and mongo only)"

[ "$bad" -eq 0 ] && echo "44-compile-flow-check: ok"
exit "$bad"
