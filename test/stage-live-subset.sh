#!/bin/sh
# on real data: assembles the operator's live-data subset (a live-data subset) in the layout of migrate/README.md
# ("Layout"), so that migrate/migrate.js and ci/full.d/92-parity-real.sh can read it and the API container can
# bind-mount it (it must be inside the worktree).
#
#   test/stage-live-subset.sh [SUBSET [DEST]]
#
# SUBSET [$OPL_ROOT/opl-migration], as the operator supplied it (read only, never changed):
#   mongo/dump.json        mongoexport of the patches collection      -> DEST/dump/patches.json
#   users.tsv              wp_users ID<TAB>display_name, no header      -> DEST/wp-users.tsv
#   uploads/<patchId>/...  sample of wp-content/uploads/patch-files     -> DEST/patch-files/<patchId>/...
#   builds/*.syx           sample of patch-builder's build/ (SYSEX_PATH) -> DEST/sysex/*.syx
#   build-js/*.min.js      the live web builds (JS_PATH, build-js/)      -> DEST/js/*.min.js   (optional; some patches have none)
# DEST [build/live-data] is emptied first. build/ is gitignored: the copy is never committed.
# Exits 3 (and says so) when SUBSET is absent, 1 when it is incomplete.
set -u
cd "$(dirname "$0")/.." || exit 2
subset=${1:-${OPL_ROOT:+$OPL_ROOT/opl-migration}}
dest=${2:-build/live-data}
[ -n "$subset" ] && [ -d "$subset" ] || { echo "stage-live-subset: no live-data subset at '${subset:-\$OPL_ROOT/opl-migration}'"; exit 3; }
for f in mongo/dump.json users.tsv; do
  [ -f "$subset/$f" ] || { echo "stage-live-subset: $subset/$f not found" >&2; exit 1; }
done

rm -rf "$dest"
mkdir -p "$dest/dump" "$dest/patch-files" "$dest/sysex" "$dest/js" || exit 2
cp "$subset/mongo/dump.json" "$dest/dump/patches.json" || exit 1
cp "$subset/users.tsv" "$dest/wp-users.tsv" || exit 1
# -p: the builds' modification times are what the page shows as "last updated".
if [ -d "$subset/uploads" ]; then
  for d in "$subset"/uploads/*; do
    [ -d "$d" ] || continue
    cp -Rp "$d" "$dest/patch-files/" || exit 1
  done
fi
if [ -d "$subset/builds" ]; then
  for f in "$subset"/builds/*.syx; do
    [ -f "$f" ] || continue
    cp -p "$f" "$dest/sysex/" || exit 1
  done
fi
if [ -d "$subset/build-js" ]; then
  for f in "$subset"/build-js/*.min.js; do
    [ -f "$f" ] || continue
    cp -p "$f" "$dest/js/" || exit 1
  done
fi
echo "stage-live-subset: $dest from $subset ($(ls "$dest/patch-files" | wc -l | tr -d ' ') upload dirs, $(ls "$dest/sysex" | wc -l | tr -d ' ') builds, $(ls "$dest/js" | wc -l | tr -d ' ') web builds)"
