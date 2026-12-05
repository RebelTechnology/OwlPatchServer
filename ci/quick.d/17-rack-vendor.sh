#!/bin/sh
# The vendored rack component (spa/src/vendor/owl-rack, owl-gen-patches docs/rack-library.md section 7,
# D197) is exactly what spa/scripts/vendor-rack.sh copied: SOURCE names a commit, every file has its
# sha256 there and matches it, and no file is there that SOURCE does not list. A changed file means
# someone edited the copy: re-vendor instead.
set -u
cd "$(dirname "$0")/../../spa/src/vendor/owl-rack" || { echo "spa/src/vendor/owl-rack missing"; exit 1; }
[ -f SOURCE ] || { echo "SOURCE missing"; exit 1; }
grep -qE '^commit: [0-9a-f]{40} ' SOURCE || { echo "SOURCE names no commit"; exit 1; }
sums=$(mktemp)
trap 'rm -f "$sums"' EXIT INT TERM
grep -E '^[0-9a-f]{64}  [A-Za-z0-9._-]+$' SOURCE > "$sums"
[ -s "$sums" ] || { echo "SOURCE lists no file"; exit 1; }
status=0
sha256sum -c --quiet "$sums" || { echo "a vendored file differs from SOURCE: re-run spa/scripts/vendor-rack.sh"; status=1; }
for f in *; do
  [ "$f" = SOURCE ] && continue
  grep -qE "^[0-9a-f]{64}  $f\$" "$sums" || { echo "$f: not listed in SOURCE"; status=1; }
done
for f in rack-component.js owl-worklet.js rack.css; do
  [ -f "$f" ] || { echo "$f missing"; status=1; }
done
[ $status -eq 0 ] && echo "rack vendor ok ($(wc -l < "$sums") files, $(sed -n 's/^commit: \([0-9a-f]\{12\}\).*/\1/p' SOURCE))"
exit $status
