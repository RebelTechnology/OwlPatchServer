#!/bin/sh
# Browser smoke of the collections pages against the fixture mock: the Collections link in the header, the list (a draft hidden from the
# public), a collection with a patch card, a YouTube frame, an audio player and raw HTML shown as text, and an
# editor creating and editing a collection with the live preview, cover and inserted media.
#
#   test/smoke-collections.sh      (builds spa/dist if missing; screenshots in test/out/collections)
#
# Servers bind 127.0.0.1 on a free port; the headless browser has its own agent-browser session.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/collections"
mkdir -p "$OUT"
rm -f "$OUT"/*.png "$OUT"/*.port "$OUT"/*.log

OPL_SESSION="${OPL_SESSION:-local}-collections"
SESSION="$OPL_SESSION"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT

ab() { agent-browser --session "$SESSION" "$@"; }

status=0
step=""
pids=""
cleanup() {
  for p in $pids; do kill "$p" 2>/dev/null; done
  ab close >/dev/null 2>&1
  agent-browser container stop >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}

expect_text() {
  got=$(ab get text "$1" 2>&1) || { fail "no element $1"; return; }
  printf '%s' "$got" | grep -qiF -- "$2" || fail "$1 does not show '$2' (shows: $(printf '%s' "$got" | head -c 300))"
}

expect_no_text() {
  got=$(ab get text "$1" 2>&1)
  printf '%s' "$got" | grep -qiF -- "$2" && fail "$1 shows '$2'"
}

wait_for() {
  ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"
}

# expect_js <expression> <expected output> <what>
expect_js() {
  got=$(ab eval "$1" 2>&1 | sed 's/^"//; s/"$//')
  printf '%s' "$got" | grep -qxF -- "$2" || fail "$3: got '$got', expected '$2'"
}

visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "$BASE/$1" >/dev/null 2>&1 || fail "could not open $1"
}

if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/build.log" 2>&1 || { echo "SPA build failed, see $OUT/build.log"; exit 1; }
fi

eval "$(node test/smoke-spa-expect.js synthetic)" || { echo "could not read the fixtures"; exit 1; }

node test/spa-server.js --fixtures synthetic --port-file "$OUT/spa.port" > "$OUT/spa-server.log" 2>&1 &
pids="$pids $!"
i=0
while [ ! -s "$OUT/spa.port" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$OUT/spa.port" ] || { echo "spa server did not start:"; cat "$OUT/spa-server.log"; exit 1; }
BASE="http://127.0.0.1:$(cat "$OUT/spa.port")"
echo "SPA on $BASE"

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }

# --- no collections yet: the header has no Collections link -----------------------------------
step="nav link hidden"
visit "patches/latest"
wait_for "!!document.querySelector('#secondary-nav-bar a[href=\"/patches/latest\"]')" "the header"
sleep 1
expect_js "String(!!document.querySelector('#secondary-nav-bar a[href=\"/collections\"]'))" false "the Collections link with no collections"
expect_no_text '#secondary-nav-bar-content' "Collections"
ab screenshot "$OUT/header-no-collections.png" >/dev/null 2>&1
check_errors

# Two collections, made through the (mock) API as an editor: one published, one draft.
NARRATIVE="# Delay pedals

Echoes from the library, with <b>raw html</b> and <script>window.hacked = 1</script> typed in.

{{patch: $ABOUT_SEO}}

{{video: https://youtu.be/dQw4w9WgXcQ}}

{{audio: /api/collections/media/0123456789abcdef.mp3}}

![a diagram](/api/collections/media/0123456789abcdef.png)"
BASE="$BASE" NARRATIVE="$NARRATIVE" node -e '
  const post = (title, narrative, published) => fetch(process.env.BASE + "/api/collections", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "x", Cookie: "mock_user=editor" },
    body: JSON.stringify({ title, narrative, published, cover: "/api/collections/media/0123456789abcdef.png" }) }).then(r => r.json());
  (async () => {
    const a = await post("Delay Pedals", process.env.NARRATIVE, true);
    const b = await post("Secret Draft", "Not yet.", false);
    if (!a.success || !b.success) { console.error(JSON.stringify([a, b])); process.exit(1); }
  })();
' || { echo "could not seed the collections"; exit 1; }

# --- the public: list and collection -------------------------------------------------------
step="nav link shown"
visit "patches/latest"
wait_for "!!document.querySelector('#secondary-nav-bar a[href=\"/collections\"]')" "the Collections link in the header"
expect_text '#secondary-nav-bar-content' "Collections"
ab screenshot "$OUT/header-desktop.png" >/dev/null 2>&1
ab set viewport 375 700 >/dev/null 2>&1
ab screenshot "$OUT/header-narrow.png" >/dev/null 2>&1
expect_js "String(document.documentElement.scrollWidth <= window.innerWidth)" true "no sideways scrolling in the narrow layout"
ab set viewport 1280 900 >/dev/null 2>&1
ab click '#secondary-nav-bar a[href="/collections"]' >/dev/null 2>&1 || fail "could not click the Collections link"
ab wait --url "**/collections" >/dev/null 2>&1 || fail "the link did not go to /collections"
check_errors

step="list"
wait_for "!!document.querySelector('#collections-list')" "the collections page"
wait_for "document.querySelectorAll('.collection-tile').length === 1" "one collection tile"
expect_text '#collections-list' "Delay Pedals"
expect_no_text '#collections-page' "Secret Draft"
expect_js "String(!!document.querySelector('#collection-new-link'))" false "the new-collection link for the public"
ab screenshot "$OUT/list.png" >/dev/null 2>&1
check_errors

step="collection"
ab click '.collection-tile' >/dev/null 2>&1 || fail "could not open the collection"
wait_for "!!document.querySelector('#collection-title')" "the collection page"
expect_text '#collection-title' "Delay Pedals"
expect_text '#collection-author' "Mock Editor"
wait_for "document.querySelectorAll('a.collection-patch-card').length === 1" "the patch card"
expect_text 'a.collection-patch-card' "$ABOUT_NAME"
expect_js "document.querySelector('a.collection-patch-card').getAttribute('href')" "/patch/$ABOUT_SEO" "the patch card link"
expect_js "document.querySelector('.collection-video iframe').src" "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" "the video frame"
expect_js "document.querySelectorAll('iframe').length + ':' + document.querySelectorAll('audio').length" "1:1" "frames and players"
expect_js "String(window.hacked === undefined && !document.querySelector('.collection-body script, .collection-body b'))" true "raw HTML stayed inert"
expect_text '.collection-body' "<b>raw html</b>"
expect_js "String(!!document.querySelector('#collection-edit-link'))" false "the edit link for the public"
ab screenshot "$OUT/collection.png" >/dev/null 2>&1
check_errors
ab click 'a.collection-patch-card .collection-patch-name' >/dev/null 2>&1 || fail "could not follow the patch card"
wait_for "document.querySelectorAll('.patch-library').length === 1" "the patch page"
check_errors

step="draft hidden"
visit "collections/secret-draft"
wait_for "!!document.querySelector('#collection-error')" "the not found message"
expect_text '#collection-error' "not found"
check_errors

step="edit denied"
visit "collections/new"
wait_for "!!document.querySelector('#collection-edit-denied')" "the denial"
expect_js "String(!!document.querySelector('#collection-form'))" false "the form for the public"
check_errors

# --- an editor: create with a live preview, then edit ---------------------------------------
ab cookies set mock_user editor >/dev/null 2>&1 || ab eval "document.cookie = 'mock_user=editor; path=/'" >/dev/null 2>&1
step="editor list"
visit "collections"
wait_for "document.querySelectorAll('.collection-tile').length === 2" "both collections for the editor"
expect_text '#collections-list' "Secret Draft"
expect_js "String(!!document.querySelector('#collection-new-link'))" true "the new-collection link"
check_errors

step="create"
visit "collections/new"
wait_for "!!document.querySelector('#collection-form')" "the edit form"
ab fill '#collection-input-title' "Fresh Set" >/dev/null 2>&1
ab fill '#collection-input-narrative' "## Hello preview

Some *emphasis*, a <u>tag</u>.

{{patch: $ABOUT_SEO}}" >/dev/null 2>&1
wait_for "!!document.querySelector('#collection-preview h2.x, #collection-preview h2')" "the preview"
expect_text '#collection-preview-title' "Fresh Set"
wait_for "document.querySelectorAll('#collection-preview a.collection-patch-card').length === 1" "the patch card in the preview"
expect_js "document.querySelector('#collection-preview h2:not(#collection-preview-title)').textContent" "Hello preview" "the markdown heading in the preview"
expect_js "String(document.querySelectorAll('#collection-preview em').length === 1 && !document.querySelector('#collection-preview u'))" true "emphasis rendered, raw tag not"
ab upload '#collection-input-cover' "$ROOT/test/fixtures/synthetic/README.md" >/dev/null 2>&1
wait_for "!!document.querySelector('#collection-edit-cover')" "the cover after an upload"
ab upload '#collection-input-media' "$ROOT/test/fixtures/synthetic/README.md" >/dev/null 2>&1
wait_for "document.querySelectorAll('#collection-preview .collection-text img').length === 1" "the inserted image in the preview"
ab check '#collection-input-published' >/dev/null 2>&1
ab screenshot "$OUT/edit-preview.png" >/dev/null 2>&1
ab click '#collection-save' >/dev/null 2>&1 || fail "could not save"
ab wait --url "**/collections/fresh-set/edit" >/dev/null 2>&1 || fail "did not go to the edit page of the new collection"
check_errors

step="update"
wait_for "document.querySelector('#collection-input-title') && document.querySelector('#collection-input-title').value === 'Fresh Set'" "the saved collection loaded"
ab fill '#collection-input-title' "Fresh Set Two" >/dev/null 2>&1
ab click '#collection-save' >/dev/null 2>&1 || fail "could not save the change"
wait_for "document.querySelector('#collection-edit-message').textContent === 'Saved.'" "the saved message"
visit "collections/fresh-set"
wait_for "!!document.querySelector('#collection-title')" "the collection page"
expect_text '#collection-title' "Fresh Set Two"
expect_js "String(!!document.querySelector('#collection-edit-link'))" true "the edit link for the editor"
ab screenshot "$OUT/collection-edited.png" >/dev/null 2>&1
check_errors

step="delete"
visit "collections/fresh-set/edit"
wait_for "document.querySelector('#collection-input-title') && document.querySelector('#collection-input-title').value === 'Fresh Set Two'" "the collection loaded"
ab eval "window.confirm = () => true" >/dev/null 2>&1
ab click '#collection-delete' >/dev/null 2>&1 || fail "could not delete"
ab wait --url "**/collections" >/dev/null 2>&1 || fail "did not go back to the list"
wait_for "document.querySelectorAll('.collection-tile').length === 2" "two collections after the delete"
expect_no_text '#collections-list' "Fresh Set"
check_errors

if [ $status -eq 0 ]; then echo "collections smoke ok (screenshots in $OUT)"; else echo "collections smoke FAILED (screenshots in $OUT)"; fi
exit $status
