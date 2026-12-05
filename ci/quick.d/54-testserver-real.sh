#!/bin/sh
# The test server's real patches (issue43, docs/testserver.md), offline. With no live-data subset (the case on a
# host without the operator's copy) the serving script's step must say "the fixtures only" and succeed, also when
# it is switched off or staging fails; with a subset (here the synthetic migration fixtures laid out as the
# operator's copy), test/preview/seed-real.js must choose patches covering every compilation type, be
# deterministic, and write what migrate/migrate.js reads, which must accept it. No docker, no network.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "54-testserver-real: node not found" >&2; exit 1; }
out=build/testserver-real-check
rm -rf "$out"; mkdir -p "$out" || exit 2
trap 'rm -rf "$out"' EXIT
fail() { echo "54-testserver-real: $*" >&2; exit 1; }

# 1. fixtures only: the subset absent, "none", an empty directory (staging fails)
mkdir "$out/empty"
for subset in "$out/absent" none "$out/empty"; do
  PREVIEW_OUT="$out/o" LOOP_ROOT="$out/absent-root" OPL_ROOT= PREVIEW_LIVE_SUBSET=$subset sh -c '
    . test/preview-stack.sh
    mkdir -p "$PREVIEW_OUT"; PREVIEW_ROOT=$(pwd)
    preview_stack_real_patches' > "$out/fixtures-only.log" 2>&1 || { cat "$out/fixtures-only.log"; fail "the step failed with subset '$subset'"; }
  grep -q 'the fixtures only' "$out/fixtures-only.log" || { cat "$out/fixtures-only.log"; fail "no 'the fixtures only' note with subset '$subset'"; }
done
# the default (no PREVIEW_LIVE_SUBSET, OPL_ROOT, LOOP_ROOT) is the fixtures only as well
env -u PREVIEW_LIVE_SUBSET -u OPL_ROOT -u LOOP_ROOT PREVIEW_OUT="$out/o" sh -c '
  . test/preview-stack.sh; mkdir -p "$PREVIEW_OUT"; PREVIEW_ROOT=$(pwd); preview_stack_real_patches' > "$out/default.log" 2>&1 \
  || fail "the step failed with nothing set"
grep -q 'the fixtures only' "$out/default.log" || fail "no 'the fixtures only' note with nothing set"
echo "ok: without a live-data subset the server has the fixtures only"

# 2. a subset: the synthetic fixtures in the operator's layout
syn=migrate/fixtures/synthetic
sub="$out/subset"
mkdir -p "$sub/mongo" "$sub/uploads" "$sub/builds" || exit 2
cp "$syn/dump/patches.json" "$sub/mongo/dump.json" || exit 1
printf '7\tSeven\n9\tNine\n11\tEleven\n' > "$sub/users.tsv"
cp -R "$syn/patch-files/." "$sub/uploads/" && cp "$syn/sysex/"*.syx "$sub/builds/" || exit 1
test/stage-live-subset.sh "$sub" "$out/staged" > "$out/stage.log" 2>&1 || { cat "$out/stage.log"; fail "staging failed"; }
node test/preview/seed-real.js select "$out/staged" "$out/sel1" > "$out/sel1.log" 2>&1 || { cat "$out/sel1.log"; fail "select failed"; }
node test/preview/seed-real.js select "$out/staged" "$out/sel2" > "$out/sel2.log" 2>&1 || fail "second select failed"
cmp -s "$out/sel1.log" "$out/sel2.log" && cmp -s "$out/sel1/dump/patches.json" "$out/sel2/dump/patches.json" || fail "the choice is not deterministic"
for t in cpp faust pd heavy gen soul maximilian; do
  grep -q " $t " "$out/sel1.log" || { cat "$out/sel1.log"; fail "no patch of compilation type $t chosen"; }
done
grep -q '^selected 9 of 10 patches' "$out/sel1.log" || { tail -n 1 "$out/sel1.log"; fail "expected 9 of the 10 synthetic patches (all but the private one without files)"; }
# a patch with uploaded sources is staged for the build step, and the migration takes the selection
[ -f "$out/sel1/patch-files/5a1b2c3d4e5f607182930001/GainPatch.hpp" ] || fail "uploaded sources not staged"
if ! MONGO_CONNECTION_STRING= node migrate/migrate.js --source "$out/sel1" --no-mongo --quiet > "$out/migrate.log" 2>&1; then
  cat "$out/migrate.log"; fail "migrate.js did not accept the selection"
fi
grep -q '^SUMMARY mode=dry-run .* patch=9 ' "$out/migrate.log" || { cat "$out/migrate.log"; fail "migrate.js did not read 9 patches"; }
echo "ok: the choice covers every compilation type, is deterministic and loads through the migration"
echo "54-testserver-real: ok"
