#!/bin/sh
# Visual-regression check for the SPA: the built SPA served on the SYNTHETIC
# fixtures must look unchanged across the dependency upgrades. Screenshots are taken headless
# at a fixed viewport, downscaled, and compared pixel-for-pixel (small tolerance) against the
# committed baseline in test/visual-baseline/.
#
#   test/visual.sh            compare against the baseline (fails on a visible difference)
#   test/visual.sh --update   (re)write the baseline from the current build
#
# The fixtures are pinned to `synthetic` explicitly (not serve.js's auto choice) so that
# adding the live API snapshot elsewhere cannot move this baseline. Servers bind 127.0.0.1 on
# a free port; the browser is headless, in its own agent-browser session/container named after
# $OPL_SESSION, closed on exit. Routes/views captured:
#   latest         /patches/latest                 (the patch list)
#   patch-source   a patch page, Source tab        (the ace source editor)
#   patch-preview  a patch page, Emulate tab        (the web-audio preview, before Play)
#   patch-device   a patch page, Device tab         (the device panel)
#   device         /device                          (the device page)
#   pd-editor      /patch/<seoName>/editor           (the Pd editor route on a stored Pd patch, signed out)
#   patch-source-pd the same patch page, Source tab   (the Pd editor in the Source tab, signed out)
# The web patch's seoName comes from the fixtures (test/smoke-spa-expect.js), so this follows
# the fixtures like the smoke does. Reduced-motion is requested and the preview is captured
# before any audio starts, so nothing animates. A difference prints which view changed and
# writes its diff image to test/out/visual/.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)

MODE=compare
[ "${1:-}" = "--update" ] && MODE=update

BASELINE="$ROOT/test/visual-baseline"
OUT="$ROOT/test/out/visual"
CMP="$ROOT/test/visual-compare.py"
SCALE=4
TOLERANCE=16
MAX_RATIO=0.02
VIEWS="latest patch-source patch-preview patch-device device pd-editor patch-source-pd"

mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log
[ "$MODE" = update ] && mkdir -p "$BASELINE"

OPL_SESSION="${OPL_SESSION:-local}-visual"
export OPL_SESSION
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser not found"; exit 2; }
ab() { agent-browser --session "$SESSION" "$@"; }

status=0
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() { echo "FAIL [$1]: $2"; status=1; }
wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "$2" "timed out waiting for $3"; }

# --- build and serve on the synthetic fixtures -------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 2; }
fi

WEB_SEO=$(node test/smoke-spa-expect.js synthetic | sed -n "s/^WEB_SEO='\(.*\)'$/\1/p")
[ -n "$WEB_SEO" ] || { echo "could not read WEB_SEO from the fixtures"; exit 2; }
EDITOR_SEO=$(node test/smoke-spa-expect.js synthetic | sed -n "s/^EDITOR_SEO='\(.*\)'$/\1/p")
[ -n "$EDITOR_SEO" ] || { echo "could not read EDITOR_SEO from the fixtures"; exit 2; }

node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 2; }
PORT=$(cat "$OUT/spa.port")
BASE="http://127.0.0.1:$PORT"
echo "visual: SPA on $BASE (synthetic fixtures, web patch '$WEB_SEO'), mode=$MODE"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 2; }
ab set media light reduced-motion >/dev/null 2>&1 || true

enc=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$WEB_SEO")
TAB='.patch-library > ul.tab-nav > li'

# shot <view>: screenshot the current page, then either compare it to the baseline or, in
# update mode, write the downscaled image as the baseline.
shot() {
  view="$1"
  full="$OUT/$view.png"
  small="$OUT/$view-small.png"
  ab screenshot "$full" >/dev/null 2>&1 || { fail "$view" "could not screenshot"; return; }
  python3 "$CMP" downscale "$full" "$small" --scale "$SCALE" >/dev/null 2>&1 \
    || { fail "$view" "could not downscale"; return; }
  if [ "$MODE" = update ]; then
    cp "$small" "$BASELINE/$view.png"
    echo "  $view: baseline written"
    return
  fi
  if [ ! -s "$BASELINE/$view.png" ]; then
    fail "$view" "no baseline $BASELINE/$view.png (run test/visual.sh --update)"
    return
  fi
  if python3 "$CMP" compare "$BASELINE/$view.png" "$small" \
      --tolerance "$TOLERANCE" --max-ratio "$MAX_RATIO" --diff "$OUT/$view-diff.png" > "$OUT/$view.cmp" 2>&1; then
    echo "  $view: $(cat "$OUT/$view.cmp")"
  else
    fail "$view" "$(cat "$OUT/$view.cmp")"
  fi
}

# Let web fonts settle so text metrics are stable before the first screenshot.
settle() { ab wait --fn "document.fonts && document.fonts.status === 'loaded'" >/dev/null 2>&1 || sleep 0.5; }

# --- latest list -------------------------------------------------------------------------
ab open "$BASE/patches/latest" >/dev/null 2>&1 || fail latest "could not open"
wait_for "document.querySelectorAll('.patch-tile').length === 8" latest "the patch tiles"
settle
shot latest

# --- a patch page: Source, Emulate (preview) and Device tabs -----------------------------
ab open "$BASE/patch/$enc#Source" >/dev/null 2>&1 || fail patch-source "could not open"
wait_for "document.querySelectorAll('$TAB').length === 4" patch-source "the four tabs"
wait_for "document.querySelectorAll('#github-files .ace_line').length > 3" patch-source "the source editor"
# Blur the editor so its cursor is not drawn (the blink would be non-deterministic).
ab eval "if (document.activeElement) document.activeElement.blur()" >/dev/null 2>&1 || true
settle
shot patch-source

ab click "$TAB:nth-child(3)" >/dev/null 2>&1 || fail patch-preview "no Emulate tab"
# The preview panel before any audio: an enabled Play button, nothing animating yet.
wait_for "[...document.querySelectorAll('.patch-preview-buttons button')].some(b => b.textContent.trim() === 'Play' && !b.disabled)" \
  patch-preview "the Play button"
settle
shot patch-preview

ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail patch-device "no Device tab"
wait_for "[...document.querySelectorAll('.white-box2')].some(e => /connect to device/i.test(e.textContent))" \
  patch-device "the device panel"
settle
shot patch-device

# --- the device page ---------------------------------------------------------------------
ab open "$BASE/device" >/dev/null 2>&1 || fail device "could not open"
wait_for "document.querySelectorAll('#two-thirds .tab-nav li').length === 2" device "the device tabs"
settle
shot device

# --- the Pd editor route -----------------------------------------------------------------
# Signed out, so read-only (no Save button). The canvas is focused on mount; blur it so no focus ring is drawn.
ab open "$BASE/patch/$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$EDITOR_SEO")/editor" >/dev/null 2>&1 \
  || fail pd-editor "could not open"
wait_for "document.querySelectorAll('.pd-editor-page .pde-editor .pde-boxes .pde-box').length > 0" pd-editor "the editor's boxes"
ab eval "if (document.activeElement) document.activeElement.blur()" >/dev/null 2>&1 || true
settle
shot pd-editor

# --- the Pd editor in the patch page's Source tab (D33 (1)) --------------------------------
ab open "$BASE/patch/$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$EDITOR_SEO")#Source" >/dev/null 2>&1 \
  || fail patch-source-pd "could not open"
wait_for "document.querySelectorAll('#github-files .pde-editor .pde-boxes .pde-box').length > 0" patch-source-pd "the editor's boxes"
ab eval "if (document.activeElement) document.activeElement.blur()" >/dev/null 2>&1 || true
settle
shot patch-source-pd
if [ "$MODE" = update ]; then
  echo "visual baseline updated in $BASELINE"
  exit 0
fi
if [ $status -eq 0 ]; then echo "visual ok (all views match the baseline)"; else echo "visual FAILED (diffs in $OUT)"; fi
exit $status
