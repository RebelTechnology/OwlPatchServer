#!/bin/sh
# Screenshot pairs for review (DEL1): one screenshot per route of the built SPA on the
# synthetic fixtures (local-<route>.png) and, only when the live API answers, the same route
# on rebeltech.org (live-<route>.png), in test/out/screenshots/. Prints SKIP for the live half
# when the live API does not answer 200.
#
#   test/screenshots.sh
#
# Live: unauthenticated GET page loads only, one page at a time, a pause between pages; one
# GET of /api/patches/ decides whether the live half runs and which patch page to take.
# The local patch page is a synthetic patch, the live one a real patch: compare the layout.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/screenshots"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.log "$OUT"/*.port "$OUT"/*.json

LOOP_SESSION="${LOOP_SESSION:-local}-shots"
export LOOP_SESSION
SESSION="$LOOP_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=30000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT
LIVE="https://www.rebeltech.org"

ab() { agent-browser --session "$SESSION" "$@"; }
enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }

pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  # The loop's wrapper only removes its container when `close` is the first argument.
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi
eval "$(node test/smoke-spa-expect.js synthetic)" || exit 1

node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start"; cat "$OUT/spa-server.log"; exit 1; }
LOCAL="http://127.0.0.1:$(cat "$OUT/spa.port")"

# name|path|ready condition (JS)
TILES="document.querySelectorAll('.patch-tile').length > 0"
routes() {
  echo "latest|patches/latest|$TILES"
  echo "popular|patches/popular|$TILES"
  echo "authors|patches/authors|document.querySelectorAll('#filter-wrapper > div').length > 1"
  echo "tags|patches/tags|document.querySelectorAll('#filter-wrapper > div').length > 1"
  echo "search|patches/search|document.querySelector('.content-container input') !== null"
  echo "patch|patch/$1|document.querySelectorAll('.patch-library > ul.tab-nav > li').length === 4"
  echo "device|device|document.querySelectorAll('#two-thirds .tab-nav li').length === 2"
}

shoot() { # shoot <prefix> <base url> <patch seoName> [width height suffix basepath]
  w=${4:-1280}; h=${5:-900}; sfx=${6:-}; bp=${7:-/patch-library/}
  ab set viewport "$w" "$h" >/dev/null 2>&1
  routes "$3" | while IFS='|' read -r name path ready; do
    ab open "about:blank" >/dev/null 2>&1
    ab open "$2$bp$path" >/dev/null 2>&1 || { echo "FAIL: could not open $2$bp$path"; continue; }
    ab wait --fn "$ready" >/dev/null 2>&1 || echo "WARN: $1 $name: page not ready, screenshot anyway"
    ab wait 1500 >/dev/null 2>&1   # fonts and images
    f="$OUT/$1-$name$sfx.png"
    ab screenshot --full "$f" >/dev/null 2>&1 || ab screenshot "$f" >/dev/null 2>&1
    [ -s "$f" ] && echo "$f" || echo "FAIL: no screenshot $f"
    [ "$1" = live ] && sleep 3
  done
}

# The local SPA now serves at / (DEL3); the live site keeps its /patch-library/ basename until
# the cutover.
shoot local "$LOCAL" "$(enc "$WEB_SEO")" 1280 900 '' /
# The header at phone width (the off-canvas menu and search are links to the main site).
shoot local "$LOCAL" "$(enc "$WEB_SEO")" 390 844 -mobile /

# Live: only when the API answers.
code=$(curl -s -o "$OUT/live-patches.json" -w '%{http_code}' --max-time 60 \
  -H 'User-Agent: OwlPatchLibrary-screenshots/1 (GET only)' "$LIVE/api/patches/")
if [ "$code" != 200 ]; then
  echo "SKIP: live screenshots (GET $LIVE/api/patches/ gave $code)"
  rm -f "$OUT/live-patches.json"
  exit 0
fi
# The live patch page: the snapshot's chosen patch if there is one, else the most starred live patch.
seo=$(node -e '
  const fs = require("fs");
  let list;
  try { list = JSON.parse(fs.readFileSync("test/fixtures/api/patches.json", "utf8")).result; }
  catch (e) { list = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).result; }
  const pub = list.filter(p => p.published);
  pub.sort((a, b) => (b.starList || []).length - (a.starList || []).length);
  process.stdout.write(encodeURIComponent(pub[0].seoName));' "$OUT/live-patches.json")
rm -f "$OUT/live-patches.json"
sleep 2
shoot live "$LIVE" "$seo"
shoot live "$LIVE" "$seo" 390 844 -mobile
