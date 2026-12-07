#!/bin/sh
# parity on real data: the live data ($OPL_ROOT/opl-migration/full when the full dump is there: the whole patches
# collection, WordPress users, every upload and build; else the subset in $OPL_ROOT/opl-migration: the whole
# patches collection and WordPress users, a sample of the uploads and builds) staged into build/live-data by
# test/stage-live-subset.sh, then the same run as ci/full.d/91-parity.sh: a fresh stack, a dry run that writes
# nothing, --apply, a second --apply that changes nothing, and migrate/parity.js in its light --sample mode, a
# data-sanity pass, not a per-patch sweep: the counts of patches, authors, tags and stars against the dump's, then
# the pages, sources and builds of a sample (every patch with an uploaded source or build present in the subset, plus
# the first PARITY_SAMPLE [20] by id; absent sources 404 and absent builds are missing on both sides), then
# PARITY_COMPILE [1] patches whose sources are all uploads present in the subset recompile, one at a time.
#
# The exhaustive every-patch check stays in 91-parity.sh on the synthetic fixtures, whose exact counts are not
# asserted here (the counts here are derived from the dump).
# Skips (exit 0, with a message) when no live data is on this host. Removes build/live-data when done, also on
# failure. Slow (stack, 7020 patches, compiles): full gate only.
set -u
cd "$(dirname "$0")/../.." || exit 2
subset=${LIVE_SUBSET:-${OPL_ROOT:+$OPL_ROOT/opl-migration}}
if [ -z "${LIVE_SUBSET:-}" ] && [ -n "$subset" ] && [ -f "$subset/full/mongo/dump.json" ]; then
  subset=$subset/full
fi
if [ -z "$subset" ] || [ ! -d "$subset" ]; then
  echo "92-parity-real: SKIP: no live data at '${subset:-\$OPL_ROOT/opl-migration}' ; nothing to check on this host"
  exit 0
fi
dest=build/live-data
trap 'rm -rf "$dest"' EXIT
trap 'exit 130' INT TERM

echo "== staging $subset"
test/stage-live-subset.sh "$subset" "$dest" || { echo "92-parity-real: staging failed" >&2; exit 1; }

echo "== dry run, no database"
mkdir -p build/parity-real || exit 2
if ! MONGO_CONNECTION_STRING= node migrate/migrate.js --source "$dest" --no-mongo --quiet > build/parity-real/offline.log 2>&1; then
  tail -n 30 build/parity-real/offline.log; echo "92-parity-real: the offline dry run failed" >&2; exit 1
fi
grep '^SUMMARY' build/parity-real/offline.log
# Every patch of the dump is read; nothing but absent source files (the subset has a sample of the uploads) and
# authors WordPress does not know may be warned about.
patches=$(grep -c . "$dest/dump/patches.json")
grep -q "^SUMMARY mode=dry-run changes=[0-9]* patch=$patches " build/parity-real/offline.log ||
  { echo "92-parity-real: the dry run did not read the $patches patches of the dump" >&2; exit 1; }
unexpected=$(grep '^warning' build/parity-real/offline.log | grep -v -e 'is not in patch-files (the live site cannot serve it either)' \
  -e '^warning: author id(s) not in the WordPress users file' -e '): no author$')
if [ -n "$unexpected" ]; then
  printf '%s\n' "$unexpected" | head -n 20; echo "92-parity-real: unexpected warnings" >&2; exit 1
fi
echo "ok: the offline dry run read $patches patches"

# PARITY_COMPILE [1]: parity.js recompiles the patches whose sources are all uploads present in the data, one of each
# compilation type first (C++ before the rest). In the subset only Flanjoe qualifies (wtable's wavetable.pd is an
# HTML page saved from GitHub, not a Pd file, so it cannot compile here any more than on the live site).
MIGRATE_SOURCE=$dest PARITY_COMPILE=${PARITY_COMPILE:-1} PARITY_SAMPLE=${PARITY_SAMPLE:-20} ci/full.d/91-parity.sh || exit 1
echo "92-parity-real: ok"
