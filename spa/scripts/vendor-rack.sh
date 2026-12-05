#!/bin/sh
# Vendor the rack component (owl-gen-patches web/rack-component.js and what it needs) into
# spa/src/vendor/owl-rack/, and record where it came from in spa/src/vendor/owl-rack/SOURCE: the
# repository, its branch and commit, and each file's sha256 (owl-gen-patches docs/rack-library.md
# section 7, D197). ci/quick.d/17-rack-vendor.sh fails when a vendored file differs from its sum, so
# the copy changes only by running this again.
#
#   spa/scripts/vendor-rack.sh <owl-gen-patches worktree>
#
# The files are copied as they are in the worktree's HEAD commit (never uncommitted changes), so SOURCE's
# commit names exactly what was copied. Both repositories are GPL-3.0; the files keep their headers.
set -eu
src="${1:-}"
[ -n "$src" ] || { echo "usage: spa/scripts/vendor-rack.sh <owl-gen-patches worktree>" >&2; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd)
dest="$here/src/vendor/owl-rack"

# The component, the modules it imports, its worklet, and its styles: rack.css builds on style.css's
# variables and panel rules and tables.css's table controls (RackPage scopes all three to the rack, D203).
FILES="rack-component.js rack-mapping.js devices.js names.js patching.js rack-state.js rack-cpu.js rack-budget.js
hash.js panel-art.js magus-leds.js oled.js owl-worklet.js rack.css style.css tables.css"

git -C "$src" rev-parse --verify -q HEAD >/dev/null || { echo "$src: not a git worktree" >&2; exit 2; }
[ -f "$src/web/rack-component.js" ] || { echo "$src: no web/rack-component.js (not owl-gen-patches?)" >&2; exit 2; }
commit=$(git -C "$src" rev-parse HEAD)
branch=$(git -C "$src" rev-parse --abbrev-ref HEAD)
date=$(git -C "$src" log -1 --format=%cI HEAD)

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM
for f in $FILES; do
  # from the commit, not the working tree: an uncommitted edit is never vendored under the commit's name
  git -C "$src" show "HEAD:web/$f" > "$tmp/$f" || { echo "web/$f is not in $commit" >&2; exit 1; }
done

{
  echo "# The rack component, vendored from owl-gen-patches by spa/scripts/vendor-rack.sh: do not edit these"
  echo "# files here; run the script again (ci/quick.d/17-rack-vendor.sh checks the sums below)."
  echo "repository: owl-gen-patches (github.com/pingdynasty/bruckert-gen-patches, unpublished at vendoring)"
  echo "branch: $branch"
  echo "commit: $commit ($date)"
  echo "path: web/"
  echo "licence: GPL-3.0, owl-gen-patches LICENSE and ATTRIBUTIONS.md (panel-art.js, magus-leds.js, oled.js:"
  echo "  Rebel Technology material, GPLv3 by its owner; nothing third-party)"
  echo "sha256:"
  (cd "$tmp" && for f in $FILES; do sha256sum "$f"; done)
} > "$tmp/SOURCE"

rm -rf "$dest"
mkdir -p "$dest"
for f in $FILES SOURCE; do cp "$tmp/$f" "$dest/$f"; done
echo "vendored $(echo $FILES | wc -w) files from owl-gen-patches $commit into spa/src/vendor/owl-rack"
