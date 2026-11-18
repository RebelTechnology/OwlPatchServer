#!/bin/sh
# DEL1: the SPA installs and builds with the current toolchain, and the built page has no run-time
# dependency on rebeltech.org assets (the API excepted).
set -eu
cd "$(dirname "$0")/../../spa"

npm ci --no-audit --no-fund --prefer-offline
npm run build

[ -s dist/index.html ] || { echo "dist/index.html missing"; exit 1; }
ls dist/assets/*.js > /dev/null || { echo "no JS bundle in dist/assets"; exit 1; }
for f in site/shopkeeper/css/styles.css site/shopkeeper-child/style.css site/patch-library/css/app-style.css \
         site/logo.png audio/synth.mp3 audio/synth.ogg; do
  [ -s "dist/$f" ] || { echo "dist/$f missing"; exit 1; }
done

# No stylesheet, script, image or font may be fetched from another host. Links (<a href>) are fine.
if grep -nE '<(link|script|img|source)[^>]*(src|href)="(https?:)?//' dist/index.html; then
  echo "dist/index.html loads a resource from another host"; exit 1
fi
if grep -rnE 'url\(["'"'"']?(https?:)?//' dist/site dist/assets --include=*.css | grep -v 'data:'; then
  echo "a stylesheet loads a resource from another host"; exit 1
fi
if grep -rn 'wp-content' dist/index.html dist/assets/*.js | grep -v 'wp-content/uploads/patch-files' | head -5 | grep .; then
  echo "built app refers to wp-content"; exit 1
fi
echo "spa build ok"
