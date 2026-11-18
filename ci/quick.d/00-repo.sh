#!/bin/sh
# Repo sanity: no committed secrets files, no large files, no build output.
set -u
status=0
files=$(git ls-files)
for f in $files; do
  case "$f" in
    *example.env) ;;
    *.env|*/.env|*.pem|*.key|*/settings.php|*owl-patch-uploader-secret.php)
      echo "secret-like file committed: $f"; status=1 ;;
    */node_modules/*|node_modules/*|build/*|*/build/*|dist/*|*/dist/*)
      echo "build output committed: $f"; status=1 ;;
  esac
  if [ -f "$f" ]; then
    size=$(wc -c < "$f")
    if [ "$size" -gt 1048576 ]; then
      echo "file over 1 MB: $f ($size bytes)"; status=1
    fi
  fi
done
[ $status -eq 0 ] && echo "repo sanity ok ($(echo "$files" | wc -l | tr -d ' ') files)"
exit $status
