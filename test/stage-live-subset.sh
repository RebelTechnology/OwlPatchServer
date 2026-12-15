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
#   build-c/<patchId>/*.zip  the C++ source builds (C_PATH, build-c/)     -> DEST/c/<patchId>/*.zip   (optional)
# The full dump has the same layout. Files are hard-linked where the filesystem allows (the full dump is several
# GB), copied otherwise; either way SUBSET is never changed.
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
mkdir -p "$dest/dump" "$dest/patch-files" "$dest/sysex" "$dest/js" "$dest/c" || exit 2
cp "$subset/mongo/dump.json" "$dest/dump/patches.json" || exit 1
cp "$subset/users.tsv" "$dest/wp-users.tsv" || exit 1
# -p: the builds' modification times are what the page shows as "last updated".
# find -exec ... {} + keeps the number of cp processes small: the full dump has tens of thousands of entries.
if [ -d "$subset/uploads" ]; then
  find "$subset/uploads" -mindepth 1 -maxdepth 1 -type d -exec cp -Rpl -t "$dest/patch-files" {} + 2>/dev/null ||
    find "$subset/uploads" -mindepth 1 -maxdepth 1 -type d -exec cp -Rp -t "$dest/patch-files" {} + || exit 1
fi
stage_files() { # stage_files <from> <name pattern> <to>
  [ -d "$1" ] || return 0
  find "$1" -maxdepth 1 -type f -name "$2" -exec cp -pl -t "$3" {} + 2>/dev/null ||
    find "$1" -maxdepth 1 -type f -name "$2" -exec cp -p -t "$3" {} + || exit 1
}
stage_files "$subset/builds" '*.syx' "$dest/sysex"
stage_files "$subset/build-js" '*.min.js' "$dest/js"
if [ -d "$subset/build-c" ]; then
  find "$subset/build-c" -mindepth 1 -maxdepth 1 -type d -exec cp -Rpl -t "$dest/c" {} + 2>/dev/null ||
    find "$subset/build-c" -mindepth 1 -maxdepth 1 -type d -exec cp -Rp -t "$dest/c" {} + || exit 1
fi
echo "stage-live-subset: $dest from $subset ($(ls "$dest/patch-files" | wc -l | tr -d ' ') upload dirs, $(ls "$dest/sysex" | wc -l | tr -d ' ') builds, $(ls "$dest/js" | wc -l | tr -d ' ') web builds, $(ls "$dest/c" | wc -l | tr -d ' ') C++ build dirs)"
