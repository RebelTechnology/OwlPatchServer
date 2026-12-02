#!/bin/sh
# Browser smoke of the built SPA against the fixture mock: the patch lists (latest,
# popular, an author, a tag, search), a patch page with every tab, the web audio preview,
# the sources (C++, multi-file, Pd, gen, a stored Pd file), the Pd editor route
# (/patch/<seoName>/editor, read-only when signed out), the not-found page, the device page, and
# the Vite dev server. Fails on page errors, console errors, missing content and wrong counts.
#
#   test/smoke-spa.sh            (from the repo root or anywhere; builds spa/dist if missing)
#
# Two fixture sets back the smoke. The list, search, filter, About-tab, device and login
# assertions run against the real API snapshot (test/fixtures/api, written by fetch.js) when it
# exists, so the smoke is proven on the real patch library; they fall back to the synthetic set
# otherwise. The web-audio preview and the source views need the uploaded sources and a web
# build, which the snapshot does not carry (fetch.js fetches only the API JSON; the live-site
# rules keep us from bulk-downloading sources), so that block always runs against the synthetic
# set (test/fixtures/synthetic), which has them. Expected counts come from the fixtures
# (test/smoke-spa-expect.js). Servers bind 127.0.0.1 on free ports; the browser is headless, in
# its own agent-browser session and container (named after $OPL_SESSION), closed on exit.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/smoke"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-smoke"
export OPL_SESSION
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

ab() { agent-browser --session "$SESSION" "$@"; }
enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }

status=0
step=""
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  # The agent-browser wrapper only removes its container when `close` is the first argument.
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

# Page errors and console errors since the last check; then clear both. An optional
# argument is a grep pattern of console errors the app logs on purpose at this step.
check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}

# expect_text <selector> <text>: the element's text contains <text> (case-insensitive,
# since the theme upper-cases some of it).
expect_text() {
  got=$(ab get text "$1" 2>&1) || { fail "no element $1"; return; }
  printf '%s' "$got" | grep -qiF -- "$2" || fail "$1 does not show '$2' (shows: $(printf '%s' "$got" | head -c 300))"
}

# expect_no_text <selector> <text>
expect_no_text() {
  got=$(ab get text "$1" 2>&1)
  printf '%s' "$got" | grep -qiF -- "$2" && fail "$1 shows '$2'"
}

# wait_for <js condition> <what>
wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

# visit <path under /> [base url]: a fresh page load (default base $BASE).
visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "${2:-$BASE}/$1" >/dev/null 2>&1 || fail "could not open $1"
}

# list_check <path> <count> <authors> [first name]: tiles and the counter after the list loads.
list_check() {
  step="list $1"
  visit "$1"
  wait_for "document.querySelectorAll('.patch-tile').length === $2" "$2 patch tiles"
  expect_text '#patch-counter' "$2 public patch"
  expect_text '#patch-counter' "by $3 author"
  [ -n "$PRIVATE_NAME" ] && expect_no_text '.content-container' "$PRIVATE_NAME"
  if [ -n "${4:-}" ]; then
    first=$(ab get text '.patch-tile .patch-title' 2>&1)
    [ "$first" = "$4" ] || fail "first patch is '$first', expected '$4'"
  fi
  check_errors
}

# --- build and serve ---------------------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi

# The main server serves the real API snapshot when it exists (auto), else the synthetic set;
# the list, search, filter, About, device and login sections run against it. The preview and
# the source views need sources and a web build, so they run against a second server pinned to
# the synthetic set (its expectations are read into SYN_* variables).
eval "$(node test/smoke-spa-expect.js auto)" || { echo "could not read the fixtures"; exit 1; }
eval "$(node test/smoke-spa-expect.js synthetic | sed 's/^/SYN_/')" || { echo "could not read the synthetic fixtures"; exit 1; }

node test/spa-server.js --fixtures auto --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 1; }
PORT=$(cat "$OUT/spa.port")
BASE="http://127.0.0.1:$PORT"
echo "SPA on $BASE ($FIXTURE_SET fixtures, $PUBLIC_COUNT public patches by $AUTHOR_TOTAL authors)"

node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa-syn.port" > "$OUT/spa-server-syn.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa-syn.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa-syn.port" ] || { echo "synthetic spa server did not start:"; cat "$OUT/spa-server-syn.log"; exit 1; }
SYNBASE="http://127.0.0.1:$(cat "$OUT/spa-syn.port")"
echo "synthetic SPA on $SYNBASE (for the preview and the source views)"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }

# --- lists -------------------------------------------------------------------------------
list_check "patches/latest" "$PUBLIC_COUNT" "$AUTHOR_TOTAL" "$LATEST_FIRST"
list_check "patches/popular" "$PUBLIC_COUNT" "$AUTHOR_TOTAL" "$POPULAR_FIRST"
list_check "patches/authors/$(enc "$AUTHOR")" "$AUTHOR_COUNT" "$AUTHOR_AUTHORS"
expect_text '#filter-bar' "$AUTHOR"
list_check "patches/tags/$(enc "$TAG")" "$TAG_COUNT" "$TAG_AUTHORS"
expect_text '#filter-bar' "$TAG"

step="index redirect"
visit ""
ab wait --url "**/patches/latest" >/dev/null 2>&1 || fail "/ did not go to patches/latest"
check_errors

step="search"
visit "patches/search"
wait_for "document.querySelector('.content-container input') !== null" "the search input"
ab fill '.content-container input' "$SEARCH_TERM" >/dev/null 2>&1 || fail "could not type in the search input"
wait_for "document.querySelectorAll('.patch-tile').length === $SEARCH_COUNT" "$SEARCH_COUNT search results for '$SEARCH_TERM'"
expect_text '#patch-counter' "$SEARCH_COUNT public patch"
check_errors

# --- a patch page, every tab ---------------------------------------------------------------
# About and Device render from the patch detail alone, so they run against the main server
# (the real snapshot when present). The Emulate (web-audio preview) and Source tabs need the
# uploaded sources and a web build, which only the synthetic set has, so they run against the
# synthetic server ($SYNBASE), driven by the SYN_* expectations.
TAB='.patch-library > ul.tab-nav > li'
step="patch $ABOUT_SEO, About"
visit "patch/$(enc "$ABOUT_SEO")"
wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
expect_text '.patch-library' "$ABOUT_NAME"
expect_text "$TAB:nth-child(1)" "About"
for p in $(echo "$ABOUT_PARAMS" | tr ' |' '_ '); do expect_text '.white-box2' "$(echo "$p" | tr '_' ' ')"; done
[ -n "$ABOUT_SYSEX" ] && expect_text '.white-box2' "SysEx"
check_errors

step="patch $ABOUT_SEO, Device"
ab click "$TAB:nth-child(2)" >/dev/null 2>&1 || fail "no Device tab"
expect_text '.white-box2' "Connect to device"
check_errors

step="patch $SYN_WEB_SEO, Emulate (synthetic)"
visit "patch/$(enc "$SYN_WEB_SEO")" "$SYNBASE"
wait_for "document.querySelectorAll('$TAB').length === 4" "the four patch tabs"
expect_text '.patch-library' "$SYN_WEB_NAME"
ab click "$TAB:nth-child(3)" >/dev/null 2>&1 || fail "no Emulate tab"
wait_for "[...document.querySelectorAll('.patch-preview-buttons button')].some(b => b.textContent.trim() === 'Play' && !b.disabled)" "an enabled Play button"
ab find role button click --name Play >/dev/null 2>&1 || fail "could not press Play"
wait_for "window.__syntheticBuild && window.__syntheticBuild.blocks > 3" "the preview to process audio"
expect_text '.patch-preview-buttons' "Stop Audio"
ab select '#patch-test-source' synth >/dev/null 2>&1 || fail "no audio input selector"
wait_for "(a => a && a.readyState >= 2 && a.currentTime > 0 && !a.error)(document.getElementById('patch-test-audio'))" "the Synth sample to play"
wait_for "window.__syntheticBuild.blocks > 10 && window.__syntheticBuild.finite && window.__syntheticBuild.peak > 0" "finite, non-silent output"
ab find role button click --name "Stop Audio" >/dev/null 2>&1 || fail "could not stop the audio"
expect_text '.patch-preview-buttons' "Start Audio"
check_errors

step="patch $SYN_WEB_SEO, Source (synthetic)"
ab click "$TAB:nth-child(4)" >/dev/null 2>&1 || fail "no Source tab"
wait_for "document.querySelectorAll('#github-files .ace_line').length > 3" "the source in the editor"
expect_text '#github-files .tab-nav' "$SYN_WEB_FILE"
check_errors

step="patch $SYN_MULTI_SEO, Source (#Source in the URL, synthetic)"
visit "patch/$(enc "$SYN_MULTI_SEO")#Source" "$SYNBASE"
wait_for "document.querySelectorAll('#github-files .tab-nav li').length === $(echo "$SYN_MULTI_FILES" | tr '|' '\n' | wc -l)" "a tab per source file"
expect_text '.patch-library' "$SYN_MULTI_NAME"
for f in $(echo "$SYN_MULTI_FILES" | tr '|' ' '); do expect_text '#github-files .tab-nav' "$f"; done
wait_for "document.querySelectorAll('#github-files .ace_line').length > 3" "the first file in the editor"
ab click '#github-files .tab-nav li:nth-child(2)' >/dev/null 2>&1 || fail "no second file tab"
wait_for "document.querySelector('#github-files .tab-nav li:nth-child(2)').classList.contains('active') && document.querySelectorAll('#github-files .ace_line').length > 3" "the second file in the editor"
check_errors

for seo in "$SYN_PD_SEO" "$SYN_GEN_SEO"; do
  step="patch $seo, Source (synthetic)"
  visit "patch/$(enc "$seo")#Source" "$SYNBASE"
  wait_for "document.querySelectorAll('#github-files .tab-content svg').length > 0" "the patch drawing"
  check_errors
done

# --- the Pd editor route (docs/pd-editor-route.md, sections 3 and 4) ----------------------
# A Pd patch whose files the API stores (/api/patch/<id>/files/<name>, with an ETag), over the synthetic set:
# its Source tab opens the stored file in the Pd editor (D33 (1)), read-only for a signed-out user, laid out
# as the C++ view (D34 (2)): the button row above the file tabs, the editor in the tab content, without the
# editor's canvas tabs (D34 (5)) or a link to the full page (D34 (4)); the patch page's "Open in editor"
# goes to /patch/<seoName>/editor, and that page mounts the editor on the file, read-only too, with its
# canvas tabs (short titles, D34 (1)), with no page or console errors.
step="patch $SYN_EDITOR_SEO, Source of a stored file in the editor (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")#Source" "$SYNBASE"
wait_for "document.querySelectorAll('#github-files .tab-content .pde-editor .pde-boxes .pde-box').length > 0" "the editor's boxes in the Source tab"
expect_text '#github-files .tab-nav' "$SYN_EDITOR_FILE"
expect_text '#git-code > .pd-editor-toolbar-slot .pd-editor-toolbar' "Read only"
[ "$(ab eval "[...document.querySelectorAll('#git-code .pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" 2>&1)" = "\"Run\"" ] \
  || fail "the signed-out Source tab editor shows a Save or Compile button, or no Run button (docs/pd-editor-run.md, L2)"
[ "$(ab eval "!!(document.querySelector('#git-code > .pd-editor-toolbar-slot').compareDocumentPosition(document.querySelector('#github-files > .tab-nav')) & Node.DOCUMENT_POSITION_FOLLOWING)" 2>&1)" = "true" ] \
  || fail "the Source tab's editor row is not above the file tabs"
[ "$(ab eval "document.querySelectorAll('#github-files .pd-editor-toolbar, #github-files .pde-tablist').length" 2>&1)" = "0" ] \
  || fail "the Source tab shows the editor's row or canvas tabs under the file tabs"
expect_text '#github-files .pde-crumbs' "${SYN_EDITOR_FILE%.pd}"
[ "$(ab eval "document.querySelectorAll('#github-files .tab-content svg:not(.pde-editor svg)').length" 2>&1)" = "0" ] \
  || fail "the Source tab still shows the pd-fileutils drawing for a stored Pd file"
[ "$(ab eval "document.querySelectorAll('#git-code a[href$=\"/editor\"]').length" 2>&1)" = "0" ] \
  || fail "the Source tab still links to the full-page editor"
ab screenshot "$OUT/source-tab-editor.png" >/dev/null 2>&1
check_errors

step="patch $SYN_EDITOR_SEO, Open in editor (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")" "$SYNBASE"
wait_for "[...document.querySelectorAll('.open-in-editor button')].some(b => b.textContent.trim() === 'Open in editor')" "the Open in editor button"
ab click '.open-in-editor button' >/dev/null 2>&1 || fail "could not press Open in editor"
ab wait --url "**/patch/$SYN_EDITOR_SEO/editor" >/dev/null 2>&1 || fail "Open in editor did not go to the editor route"
wait_for "document.querySelectorAll('.pd-editor-page .pde-editor .pde-boxes .pde-box').length > 0" "the editor's boxes"
check_errors

step="editor route $SYN_EDITOR_SEO (synthetic)"
visit "patch/$(enc "$SYN_EDITOR_SEO")/editor" "$SYNBASE"
wait_for "document.querySelectorAll('.pd-editor-page .pde-editor .pde-boxes .pde-box').length > 0" "the editor's boxes"
expect_text '.pd-editor-page h5' "$SYN_EDITOR_NAME"
expect_text '.pd-editor-page .pde-tablist' "${SYN_EDITOR_FILE%.pd}"
[ "$(ab eval "document.querySelector('.pd-editor-page .pde-tablist [role=tab]').getAttribute('title')" 2>&1)" = "\"$SYN_EDITOR_FILE\"" ] \
  || fail "the route page's canvas tab has not the file name as its tooltip"
expect_text '.pd-editor-toolbar' "Read only"
[ "$(ab eval "[...document.querySelectorAll('.pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" 2>&1)" = "\"Run\"" ] \
  || fail "the signed-out editor shows a Save or Compile button, or no Run button (docs/pd-editor-run.md, L2)"
expect_text '.pd-editor-page' "Back to the patch page"
ab screenshot "$OUT/pd-editor.png" >/dev/null 2>&1
check_errors

step="patch not found"
visit "patch/no-such-patch-fixture"
ab wait --url "**/patch-not-found" >/dev/null 2>&1 || fail "an unknown patch did not go to patch-not-found"
# fetchPatchDetails logs the API's 404 before it redirects.
check_errors '^\[error\] bad status: 404$'

# --- the device page ---------------------------------------------------------------------
step="device"
visit "device"
wait_for "document.querySelectorAll('#two-thirds .tab-nav li').length === 2" "the Patches and Resources tabs"
expect_text '.content-container' "Device Status"
expect_text '.content-container' "Connect to device"
expect_text '#two-thirds .tab-nav' "Resources"
ab click '#two-thirds .tab-nav li:nth-child(2)' >/dev/null 2>&1 || fail "no Resources tab"
ab click '#two-thirds .tab-nav li:nth-child(1)' >/dev/null 2>&1 || fail "no Patches tab"
check_errors

# --- the login chooser --------------------------------------------------------------------
# My Patches sends a logged-out user to /login, which is an OIDC provider chooser (no WordPress
# wp-login redirect). Its links start the API's login flow, one per provider.
step="login chooser"
visit "login"
# The WordPress link is always shown; the Google link is hidden until the Google provider is
# configured on the server, so it is not asserted here.
wait_for "document.querySelectorAll('.content-container a').length >= 1" "the chooser links"
hrefs=$(ab eval "[...document.querySelectorAll('.content-container a')].map(a => a.getAttribute('href')).join('\n')" 2>&1)
printf '%s' "$hrefs" | grep -q '/api/login?provider=wordpress&returnTo=' || fail "no WordPress login link (got: $hrefs)"
printf '%s' "$hrefs" | grep -q 'wp-login' && fail "a WordPress wp-login link remains"
check_errors

step="my patches sends a logged-out user to login"
visit "patches/latest"
wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "the list"
myp=$(ab get attr '#secondary-nav-bar a[href$="login"]' href 2>&1)
printf '%s' "$myp" | grep -q 'login' || fail "My Patches does not link to login (got: $myp)"
check_errors

# --- the header at phone width -------------------------------------------------------------
# The theme's off-canvas menu and search overlay need its JavaScript, which is not reproduced:
# the menu and search buttons are plain links to the main site (cycle 1, spa-vite).
step="header at phone width"
ab set viewport 390 844 >/dev/null 2>&1
visit "patches/latest"
wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "the list at phone width"
for b in '.offcanvas-menu-button.hide-for-large a|https://www.rebeltech.org/' \
         '.offcanvas-menu-button.search-button a|https://www.rebeltech.org/?post_type=product'; do
  sel=${b%%|*}; href=${b#*|}
  ab is visible "$sel i" 2>/dev/null | grep -q true || fail "$sel is not visible"
  got=$(ab get attr "$sel" href 2>&1)
  [ "$got" = "$href" ] || fail "$sel links to '$got', expected '$href'"
done
check_errors
ab set viewport 1280 900 >/dev/null 2>&1

# --- the Vite dev server, against the main mock ------------------------------------------
step="vite dev"
node test/fixtures/serve.js "$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')" auto \
  > "$OUT/mock.log" 2>&1 &
pids="$pids $!"
i=0
while ! grep -q listening "$OUT/mock.log" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
MOCK_URL=$(sed -n 's/.*listening on \(http[^ ]*\).*/\1/p' "$OUT/mock.log")
DEV_PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
(cd spa && OWL_API_TARGET="$MOCK_URL" exec npx vite --port "$DEV_PORT" --strictPort) > "$OUT/vite-dev.log" 2>&1 &
pids="$pids $!"
i=0
while ! grep -q "Local:" "$OUT/vite-dev.log" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.2; i=$((i + 1)); done
if [ -z "$MOCK_URL" ] || ! grep -q "Local:" "$OUT/vite-dev.log"; then
  fail "the mock or the dev server did not start (see $OUT/mock.log, $OUT/vite-dev.log)"
else
  # Pre-warm the dev server before the timed browser wait. The rolldown dependency pre-scan
  # aborts on the JSX in spa/src/index.js (the owl-jsx-in-js plugin transforms it only at
  # request time), so Vite optimizes dependencies on demand: the first load of the entry
  # module pulls in /node_modules/.vite/deps/*.js, and when that optimize finishes Vite
  # sends the client a full-page reload. On a busy host this can exceed the 20 s browser
  # wait and the first page load misses the window. Here we fetch the entry module the way
  # the browser does, then fetch every optimized-dependency URL it imports; those requests
  # are held until the optimize settles, so when the browser opens and starts its 20 s tile
  # wait the dependencies are already built and no reload is pending.
  if node -e '
    const base = process.argv[1];
    const deadlineMs = 120000, start = Date.now();
    const elapsed = () => ((Date.now() - start) / 1000).toFixed(1);
    (async () => {
      let attempt = 0;
      for (;;) {
        attempt++;
        try {
          await (await fetch(base + "/")).text();
          const entry = await fetch(base + "/src/index.js");
          const code = await entry.text();
          // The served entry rewrites bare imports to /node_modules/.vite/deps/*.js?v=<hash>.
          const deps = [...new Set([...code.matchAll(/["(](\/node_modules\/\.vite\/deps\/[^"\s)]+)/g)].map(m => m[1]))];
          const results = await Promise.all(deps.map(d => fetch(base + d).then(r => r.status)));
          const bad = results.filter(s => s !== 200).length;
          if (entry.status === 200 && deps.length > 0 && bad === 0) {
            console.error(`dev server warm after ${elapsed()}s: ${deps.length} optimized deps served (${attempt} attempt(s))`);
            process.exit(0);
          }
          console.error(`attempt ${attempt}: entry ${entry.status}, ${deps.length} deps, ${bad} not ready`);
        } catch (e) {
          console.error(`attempt ${attempt}: ${e.code || e.message}`);
        }
        if (Date.now() - start > deadlineMs) {
          console.error(`dev server not warm after ${deadlineMs / 1000}s`);
          process.exit(1);
        }
        await new Promise(r => setTimeout(r, 1000));
      }
    })();
  ' "http://127.0.0.1:$DEV_PORT" >> "$OUT/vite-dev.log" 2>&1; then
    tail -n 1 "$OUT/vite-dev.log"
  else
    fail "the dev server did not warm up within 120 s (see $OUT/vite-dev.log)"
  fi
  ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
  ab open "http://127.0.0.1:$DEV_PORT/patches/latest" >/dev/null 2>&1 || fail "could not open the dev server"
  wait_for "document.querySelectorAll('.patch-tile').length === $PUBLIC_COUNT" "$PUBLIC_COUNT patch tiles from the dev server"
  ab open "http://127.0.0.1:$DEV_PORT/patch/$(enc "$ABOUT_SEO")" >/dev/null 2>&1
  wait_for "document.querySelectorAll('$TAB').length === 4" "the patch page from the dev server"
  check_errors
fi

if [ $status -eq 0 ]; then echo "spa smoke ok"; else echo "spa smoke FAILED (screenshots in $OUT)"; fi
exit $status
