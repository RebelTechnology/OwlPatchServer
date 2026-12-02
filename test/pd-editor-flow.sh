#!/bin/sh
# The Pd editor route, signed in, end to end on the Pd seed: the real, built SPA in a real browser against
# the real API, a throwaway Mongo seeded with the Pd seed (test/seed/pd-seed.js, files in the API's upload
# storage) and the mock OpenID Connect provider, all on 127.0.0.1 (docs/pd-editor-route.md, section 4).
#
#   test/pd-editor-flow.sh        (from the repo root or anywhere; builds spa/dist and api deps if missing)
#
# The flow, on the `pdlang` seed patch "Pd Seed Delay" (owned by Mock User, wp_user_id 42):
#   signed out   /patch/<seo>/editor mounts the editor read-only: no Save, "Sign in to compile"
#   sign in      as Mock User through the SPA's login link, back on the editor route
#   open         the editor shows the stored file; Save is offered and disabled while unedited
#   edit         place an object box ([print pd-editor-flow]) with Ctrl+1 on the canvas
#   save         one conditional PUT; the editor reports "Saved."; GET of the file has the box
#   reload       a fresh load of the route shows the box; the rest of the file is unchanged
#   Source tab   the patch page's Source tab shows the same editor (D33 (1)): read-only signed out, its button
#                row above the file tabs and no canvas tabs (D34 (2), (5)); signed in,
#                its Save and Compile are site buttons in one row (B32), an edit survives a page tab change
#                (the editor stays mounted), Save writes one more box, and a reload shows it
#   nav guard    (B37) with an unsaved edit in the Source tab a nav bar link asks first: dismissed, the page and
#                the edit stay; accepted, it leaves; a clean page never asks
#   Run          (B24 L2) the Run button is in the editor's row, signed out and signed in, route and Source tab. With no
#                /pdlang/ artefact (the front door answers 404) Run says plainly that it is unavailable because the
#                compiler file is not installed on this server, sends nothing to /api/compile/ (signed out) and
#                the button comes back; with a stub artefact (version.json and a few bytes, never the real 26 MB wasm)
#                Run starts the in-browser compiler, which cannot load the stub: a clear message, no page error
#   New Pd patch (B24 L4) My Patches has a "New Pd patch" entry next to "Create patch"; its dialog refuses a blank
#                name, creates an unpublished pdlang patch with main.pd (the empty canvas) and opens
#                /patch/<seo>/editor; the same name again is a field error "Patch name already taken."
#   not mine     a seed patch of another user (Pd Seed HeavyTest) opens read-only while signed in
#   signed out   after logout the route is read-only again and shows the edit
# Fails on any agent-browser page/console error and on missing expected content. Wiring as test/smoke-flow.sh
# (ci/full.d/80-spa-flow.sh); the browser is headless in its own agent-browser session named after
# $OPL_SESSION, closed on exit. Screenshots in test/out/pd-editor-flow/.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
OUT="$ROOT/test/out/pd-editor-flow"
rm -rf "$OUT"
mkdir -p "$OUT/uploads" || exit 2

for c in docker node python3 curl agent-browser; do
  command -v "$c" >/dev/null 2>&1 || { echo "pd-editor-flow: $c not found" >&2; exit 1; }
done

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-pdeflow
OPL_SESSION="${OPL_SESSION:-local}-pdeflow"
export OPL_SESSION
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
  docker rm -f "$name-mongo" >/dev/null 2>&1
  rm -rf "$OUT/uploads" "$OUT/pdlang"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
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

wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }

# expect_eval <js> <expected> <what>: the expression's printed value is <expected> (a string result without
# the quotes agent-browser prints it with).
expect_eval() {
  got=$(ab eval "$1" 2>&1 | sed 's/^"\(.*\)"$/\1/')
  [ "$got" = "$2" ] || fail "$3 (got: $got, expected: $2)"
}

set_identity() {
  curl -fsS -m 5 -o /dev/null -X POST --data "$1" "$IDP/__identity" 2>/dev/null \
    || fail "could not set the mock identity"
}

# visit <path>: a fresh page load with cleared error buffers.
visit() {
  ab open "about:blank" >/dev/null 2>&1
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
  ab open "$SITE/$1" >/dev/null 2>&1 || fail "could not open $1"
}

# The editor has mounted the patch's files (a box drawn on the canvas).
BOXES='.pd-editor-page .pde-editor .pde-boxes .pde-box'
CANVAS='.pd-editor-page .pde-editor .pde-boxes'
wait_editor() { wait_for "document.querySelectorAll('$BOXES').length > 0" "the editor's boxes"; }
# The same editor in the patch page's Source tab (D33 (1)).
SBOXES='#github-files .pde-editor .pde-boxes .pde-box'
SCANVAS='#github-files .pde-editor .pde-boxes'
# Its button row is above the file tabs (D34 (2)), in the slot under the 'Patch code' heading.
STOOLBAR='#git-code > .pd-editor-toolbar-slot .pd-editor-toolbar'
PAGETAB='.patch-library > ul.tab-nav > li'

# --- build the SPA and the API deps ------------------------------------------------------
if [ ! -s spa/dist/index.html ]; then
  (cd spa && { [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline; } && npm run build) \
    > "$OUT/spa-build.log" 2>&1 || { echo "SPA build failed, see $OUT/spa-build.log"; exit 1; }
fi
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) > "$OUT/api-install.log" 2>&1 || exit 1

# --- the seed patches the flow uses (from pd-seed.js) ------------------------------------
eval "$(node -e '
const pd = require("./test/seed/pd-seed");
const by = n => pd.patches.find(p => p.name === n);
const mine = by("Pd Seed Delay"), other = by("Pd Seed HeavyTest");
const q = s => "\x27" + String(s).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
const out = { MINE_ID: mine._id, MINE_SEO: mine.seoName, MINE_TYPE: mine.compilationType,
  MINE_FILE: pd.files[mine._id][0].name, MINE_FROM: pd.files[mine._id][0].from,
  MINE_WPID: mine.author.wordpressId, MINE_USER: mine.author.name,
  OTHER_SEO: other.seoName, OTHER_WPID: other.author.wordpressId };
for (const [k, v] of Object.entries(out)) console.log(k + "=" + q(v));
')" || { echo "pd-editor-flow: could not read the Pd seed" >&2; exit 1; }
[ "$MINE_TYPE" = pdlang ] || { echo "pd-editor-flow: $MINE_SEO is $MINE_TYPE, expected pdlang" >&2; exit 1; }
[ "$MINE_WPID" != "$OTHER_WPID" ] || { echo "pd-editor-flow: the two seed patches have the same owner" >&2; exit 1; }

# --- four free ports on 127.0.0.1 --------------------------------------------------------
ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 idp_port=$3 site_port=$4
SITE="http://127.0.0.1:$site_port"
IDP="http://127.0.0.1:$idp_port"

# --- mongo and the seed (synthetic patches plus the Pd seed, files in UPLOAD_PATH) --------
echo "== mongo ($name-mongo on 127.0.0.1:$mongo_port)"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$OUT/mongo.id" 2>&1 \
  || { cat "$OUT/mongo.id"; echo "pd-editor-flow: could not start mongo" >&2; exit 1; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "pd-editor-flow: mongo did not come up" >&2; exit 1; }
  sleep 1
done
MONGO_URL="mongodb://127.0.0.1:$mongo_port/owl_pdeflow"

echo "== seed"
MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches API_DIR="$ROOT/api" UPLOAD_PATH="$OUT/uploads" \
  node test/seed/seed.js --synthetic > "$OUT/seed.log" 2>&1 || { cat "$OUT/seed.log"; echo "pd-editor-flow: seed failed" >&2; exit 1; }
grep '^PD-SEEDED ' "$OUT/seed.log" || { cat "$OUT/seed.log"; echo "pd-editor-flow: no Pd seed" >&2; exit 1; }

# --- mock provider, API, front door -----------------------------------------------------
echo "== mock provider, API, front door"
node test/oidc/provider.js --port "$idp_port" --client-id opl-client --client-secret opl-client-secret \
  --redirect-uri "$SITE/api/login/callback" > "$OUT/idp.log" 2>&1 &
pids="$pids $!"

(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="$MONGO_URL" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$SITE" SESSION_SECRET="pd-editor-flow-session-secret-0123456789" \
  UPLOAD_PATH="$OUT/uploads" \
  OIDC_WORDPRESS_ISSUER="$IDP" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  PATCH_BUILDER_PATH=/nonexistent/patch-builder.php HEAVY_BUILD_SCRIPT_PATH=/nonexistent/compile-heavy.sh \
  BUILD_SOURCE_PATH="$OUT/build-src" BUILD_TEMP_PATH="$OUT/build-tmp" \
  SYSEX_PATH="$OUT/build" JS_PATH="$OUT/build-js" C_PATH="$OUT/build-c" JS_BUILD_TYPE=min \
  exec node bin/www
) > "$OUT/api.log" 2>&1 &
pids="$pids $!"

mkdir -p "$OUT/pdlang"
node test/flow-server.js "$site_port" "$api_port" --pdlang "$OUT/pdlang" > "$OUT/front.log" 2>&1 &
pids="$pids $!"

i=0
until curl -fsS -m 3 -o /dev/null "$SITE/api/patches" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$SITE/" 2>/dev/null \
  && curl -fsS -m 3 -o /dev/null "$IDP/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 40 ]; then
    tail -n 30 "$OUT/api.log" "$OUT/idp.log" "$OUT/front.log"
    echo "pd-editor-flow: the API, provider or front door did not come up" >&2
    exit 1
  fi
  sleep 1
done
echo "SPA + API on $SITE, provider on $IDP"

# The stored file as the API serves it, before the flow: the seed's tracked bytes.
FILE_URL="$SITE/api/patch/$MINE_ID/files/$MINE_FILE"
curl -fsS -m 5 -o "$OUT/before.pd" "$FILE_URL" || { echo "pd-editor-flow: cannot read $FILE_URL" >&2; exit 1; }
cmp -s "$OUT/before.pd" "$MINE_FROM" || { echo "pd-editor-flow: $FILE_URL differs from $MINE_FROM" >&2; exit 1; }

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start"; exit 1; }
EDITOR="patch/$MINE_SEO/editor"
MARK="pd-editor-flow"

# =========================================================================================
# The flow
# =========================================================================================

step="signed out: read-only"
visit "$EDITOR"
wait_editor
expect_text '.pd-editor-toolbar' "Read only: sign in as the author to edit."
expect_text '.pd-editor-page .pde-tablist' "${MINE_FILE%.pd}"
expect_eval "[...document.querySelectorAll('.pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" \
  "Run|Sign in to compile" "the signed-out toolbar is not just 'Run' and 'Sign in to compile'"
ab screenshot "$OUT/signed-out.png" >/dev/null 2>&1
check_errors

# Run without the in-browser compiler's artefact: /pdlang/ answers 404 (the front door serves nothing there yet).
# 404s of the artefact are logged by the browser as console errors; they are expected here.
NOART='Failed to load resource'
step="signed out: Run without a pdlang artefact says so"
wait_for "[...document.querySelectorAll('.pd-editor-run')].some(b => b.textContent.trim() === 'Run' && !b.disabled)" "the Run button"
ab click '.pd-editor-run' >/dev/null 2>&1 || fail "could not press Run"
wait_for "document.querySelector('.pd-editor-run-note') !== null" "the Run message"
expect_text '.pd-editor-run-note' "Run unavailable: the compiler file (pdlang.wasm) is not installed on this server."
expect_no_text '.pd-editor-run-note' "Sign in"
# signed out, the in-browser compiler only (D9, D37): no request to the online compile proxy
expect_eval "performance.getEntriesByType('resource').some(e => e.name.includes('/api/compile'))" "false" \
  "a signed-out Run sent a request to /api/compile/"
expect_eval "document.querySelector('.pd-editor-run').textContent.trim()" "Run" "the Run button did not come back"
ab screenshot "$OUT/run-no-artefact.png" >/dev/null 2>&1
check_errors "$NOART"

step="signed out: the Source tab's editor is read-only"
visit "patch/$MINE_SEO#Source"
wait_for "document.querySelectorAll('$SBOXES').length > 0" "the editor's boxes in the Source tab"
expect_text "$STOOLBAR" "Read only: sign in as the author to edit."
expect_eval "[...document.querySelectorAll('$STOOLBAR button')].map(b => b.textContent.trim()).join('|')" \
  "Run|Sign in to compile" "the signed-out Source tab toolbar is not just 'Run' and 'Sign in to compile'"
expect_eval "document.querySelectorAll('#github-files .pde-tablist, #github-files .pd-editor-toolbar, #git-code .pd-editor-open-full').length" \
  "0" "the Source tab shows canvas tabs, the row under the file tabs or the full-page link"
ab screenshot "$OUT/source-signed-out.png" >/dev/null 2>&1
check_errors

step="sign in as $MINE_USER"
set_identity "{\"sub\":\"pde-flow-$MINE_WPID\",\"name\":\"$MINE_USER\",\"wp_user_id\":$MINE_WPID}"
ab open "$SITE/api/login?provider=wordpress&returnTo=%2Fpatch%2F$MINE_SEO%2Feditor" >/dev/null 2>&1 \
  || fail "could not start the WordPress login"
ab wait --url "**/$EDITOR" >/dev/null 2>&1 || fail "login did not land back on the editor route"
wait_editor
check_errors

step="open: writable, nothing to save"
wait_for "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save')" "the Save button"
expect_eval "[...document.querySelectorAll('.pd-editor-toolbar button')].find(b => b.textContent.trim() === 'Save').disabled" \
  "true" "Save is enabled before any edit"
expect_no_text '.pd-editor-toolbar' "Read only"
expect_no_text "$CANVAS" "$MARK"
boxes_before=$(ab eval "document.querySelectorAll('$BOXES').length" 2>&1)
check_errors

step="edit: place [print $MARK]"
# An empty spot of the canvas, below and right of the seed's boxes (viewport coordinates).
spot=$(ab eval "(r => Math.round(r.left + r.width * 0.5) + ' ' + Math.round(r.top + r.height * 0.45))(document.querySelector('.pd-editor-page .pde-viewport').getBoundingClientRect())" 2>&1 | tr -d '"')
set -- $spot
[ $# -eq 2 ] || fail "no canvas position (got: $spot)"
ab mouse move "$1" "$2" >/dev/null 2>&1
ab mouse down >/dev/null 2>&1
ab mouse up >/dev/null 2>&1
ab press Control+1 >/dev/null 2>&1 || fail "could not press Ctrl+1"
wait_for "document.querySelector('.pde-text-input') !== null" "the new box's text input"
ab keyboard type "print $MARK" >/dev/null 2>&1 || fail "could not type the box text"
ab press Enter >/dev/null 2>&1
wait_for "document.querySelectorAll('$BOXES').length === $boxes_before + 1" "one more box"
expect_text "$CANVAS" "print $MARK"
wait_for "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save' && !b.disabled)" "Save to be enabled"
check_errors

step="save"
ab click '.pd-editor-toolbar button' >/dev/null 2>&1 || fail "could not press Save"
wait_for "document.querySelector('.pd-editor-page').textContent.includes('Saved.')" "the editor to report Saved."
wait_for "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save' && b.disabled)" "Save to be disabled again"
curl -fsS -m 5 -o "$OUT/after.pd" "$FILE_URL" || fail "cannot read $FILE_URL after the save"
grep -q "^#X obj [0-9-]* [0-9-]* print $MARK;\$" "$OUT/after.pd" || fail "the saved file has no [print $MARK] line"
# The edit adds exactly one line: every line of the seed file is still there, in order.
grep -v "print $MARK;\$" "$OUT/after.pd" | cmp -s - "$OUT/before.pd" || fail "the save changed more than the new box"
ab screenshot "$OUT/saved.png" >/dev/null 2>&1
check_errors

step="reload: the edit is there"
visit "$EDITOR"
wait_editor
expect_text "$CANVAS" "print $MARK"
expect_eval "document.querySelectorAll('$BOXES').length" "$((boxes_before + 1))" "the reloaded box count"
wait_for "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save' && b.disabled)" "a disabled Save after the reload"
ab screenshot "$OUT/reloaded.png" >/dev/null 2>&1
check_errors

SMARK="source-tab-flow"
step="signed in: Run with a stub pdlang artefact (no real wasm)"
STUB=0123456789abcdef0123456789abcdef01234567
mkdir -p "$OUT/pdlang/$STUB" || fail "could not write the stub artefact"
printf '{"version":"%s"}\n' "$STUB" > "$OUT/pdlang/version.json"
printf 'export default function pdlang() { throw new Error("stub artefact"); }\n' > "$OUT/pdlang/$STUB/pdlang.js"
printf '\000asm\001\000\000\000' > "$OUT/pdlang/$STUB/pdlang.wasm"
visit "$EDITOR"
wait_editor
wait_for "[...document.querySelectorAll('.pd-editor-run')].some(b => b.textContent.trim() === 'Run' && !b.disabled)" "the Run button"
expect_eval "[...document.querySelectorAll('.pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" \
  "Save|Run|Compile" "the signed-in owner's toolbar"
ab click '.pd-editor-run' >/dev/null 2>&1 || fail "could not press Run"
wait_for "document.querySelector('.pd-editor-run-note') !== null" "the Run message"
expect_text '.pd-editor-run-note' "could not start"
expect_eval "document.querySelector('.pd-editor-run').textContent.trim()" "Run" "the Run button did not come back"
ab screenshot "$OUT/run-stub-artefact.png" >/dev/null 2>&1
# a stub that cannot start is a message, not a page error; the Worker's own failure may reach the console
check_errors "$NOART"

step="Source tab: edit, keep the edit across tabs, save"
visit "patch/$MINE_SEO#Source"
wait_for "document.querySelectorAll('$SBOXES').length > 0" "the editor's boxes in the Source tab"
expect_text "$SCANVAS" "print $MARK"
wait_for "[...document.querySelectorAll('$STOOLBAR button')].some(b => b.textContent.trim() === 'Save' && b.disabled)" "a disabled Save in the Source tab"
expect_eval "[...document.querySelectorAll('$STOOLBAR button')].every(b => b.classList.contains('btn-large'))" "true" \
  "the Source tab's editor buttons do not use the site's button class"
expect_eval "new Set([...document.querySelectorAll('$STOOLBAR button')].map(b => Math.round(b.getBoundingClientRect().top))).size" "1" \
  "the Source tab's editor buttons are not in one row"
sboxes_before=$(ab eval "document.querySelectorAll('$SBOXES').length" 2>&1)
ab eval "document.querySelector('#github-files .pde-viewport').scrollIntoView({block: 'center'})" >/dev/null 2>&1
spot=$(ab eval "(r => Math.round(r.left + r.width * 0.6) + ' ' + Math.round(r.top + r.height * 0.25))(document.querySelector('#github-files .pde-viewport').getBoundingClientRect())" 2>&1 | tr -d '"')
set -- $spot
[ $# -eq 2 ] || fail "no Source tab canvas position (got: $spot)"
ab mouse move "$1" "$2" >/dev/null 2>&1
ab mouse down >/dev/null 2>&1
ab mouse up >/dev/null 2>&1
ab press Control+1 >/dev/null 2>&1 || fail "could not press Ctrl+1"
wait_for "document.querySelector('#github-files .pde-text-input') !== null" "the new box's text input"
ab keyboard type "print $SMARK" >/dev/null 2>&1 || fail "could not type the box text"
ab press Enter >/dev/null 2>&1
wait_for "document.querySelectorAll('$SBOXES').length === $sboxes_before + 1" "one more box in the Source tab"
expect_text "$STOOLBAR" "Unsaved changes."
# Another page tab and back: the editor stays mounted, so the unsaved edit is still there.
ab click "$PAGETAB:nth-child(1)" >/dev/null 2>&1 || fail "no About tab"
wait_for "getComputedStyle(document.querySelector('.patch-source-tab')).display === 'none'" "the Source tab to be hidden"
ab click "$PAGETAB:nth-child(4)" >/dev/null 2>&1 || fail "no Source tab"
wait_for "document.querySelectorAll('$SBOXES').length === $sboxes_before + 1" "the unsaved box after a tab change"
expect_text "$SCANVAS" "print $SMARK"
wait_for "[...document.querySelectorAll('$STOOLBAR button')].some(b => b.textContent.trim() === 'Save' && !b.disabled)" "Save to be enabled in the Source tab"
ab screenshot "$OUT/source-signed-in.png" >/dev/null 2>&1
# The sidebar starts collapsed (editor 0.1.2, D33): open it through its toggle, then collapse it again.
ab click "#github-files .pde-side-toggle" >/dev/null 2>&1 || fail "no sidebar toggle in the Source tab"
wait_for "document.querySelector('#github-files .pde-sidebar') !== null && !document.querySelector('#github-files .pde-sidebar').hidden" "the Source tab sidebar to open"
ab screenshot "$OUT/source-signed-in-sidebar.png" >/dev/null 2>&1
ab click "#github-files .pde-side-toggle" >/dev/null 2>&1 || fail "no sidebar toggle in the Source tab"
wait_for "document.querySelector('#github-files .pde-sidebar').hidden" "the Source tab sidebar to collapse"
ab click "$STOOLBAR .pd-editor-save" >/dev/null 2>&1 || fail "could not press Save in the Source tab"
wait_for "document.querySelector('#github-files').textContent.includes('Saved.')" "the Source tab editor to report Saved."
wait_for "[...document.querySelectorAll('$STOOLBAR button')].some(b => b.textContent.trim() === 'Save' && b.disabled)" "Save to be disabled again in the Source tab"
curl -fsS -m 5 -o "$OUT/after-source.pd" "$FILE_URL" || fail "cannot read $FILE_URL after the Source tab save"
grep -q "^#X obj [0-9-]* [0-9-]* print $SMARK;\$" "$OUT/after-source.pd" || fail "the saved file has no [print $SMARK] line"
grep -v "print $SMARK;\$" "$OUT/after-source.pd" | cmp -s - "$OUT/after.pd" || fail "the Source tab save changed more than the new box"
ab screenshot "$OUT/source-saved.png" >/dev/null 2>&1
check_errors

step="Source tab: reload shows the edit"
visit "patch/$MINE_SEO#Source"
wait_for "document.querySelectorAll('$SBOXES').length === $sboxes_before + 1" "the saved box after a reload"
expect_text "$SCANVAS" "print $SMARK"
check_errors

step="Source tab: an unsaved edit asks before in-app navigation (B37)"
NAVLATEST="document.querySelector('#secondary-nav-bar a[href\$=\"patches/latest\"]').click()"
# window.confirm is replaced by a counter that answers window.__answer.
FAKECONFIRM="window.__asked = 0; window.__answer = false; window.confirm = () => { window.__asked++; return window.__answer; }"
# Clean page: the nav bar link leaves without asking.
visit "patch/$MINE_SEO#Source"
wait_for "document.querySelectorAll('$SBOXES').length > 0" "the editor's boxes in the Source tab"
ab eval "$FAKECONFIRM; $NAVLATEST; 0" >/dev/null 2>&1
wait_for "location.pathname.endsWith('/patches/latest')" "the clean nav bar click to leave"
expect_eval "window.__asked" "0" "a clean page asked before leaving"
# Unsaved edit: the nav bar link asks; dismissed, the page and the edit stay.
visit "patch/$MINE_SEO#Source"
wait_for "document.querySelectorAll('$SBOXES').length > 0" "the editor's boxes in the Source tab"
nboxes=$(ab eval "document.querySelectorAll('$SBOXES').length" 2>&1)
ab eval "$FAKECONFIRM; document.querySelector('#github-files .pde-viewport').scrollIntoView({block: 'center'}); 0" >/dev/null 2>&1
spot=$(ab eval "(r => Math.round(r.left + r.width * 0.6) + ' ' + Math.round(r.top + r.height * 0.6))(document.querySelector('#github-files .pde-viewport').getBoundingClientRect())" 2>&1 | tr -d '"')
set -- $spot
[ $# -eq 2 ] || fail "no Source tab canvas position (got: $spot)"
ab mouse move "$1" "$2" >/dev/null 2>&1
ab mouse down >/dev/null 2>&1
ab mouse up >/dev/null 2>&1
ab press Control+1 >/dev/null 2>&1 || fail "could not press Ctrl+1"
wait_for "document.querySelector('#github-files .pde-text-input') !== null" "the new box's text input"
ab keyboard type "print nav-guard-flow" >/dev/null 2>&1 || fail "could not type the box text"
ab press Enter >/dev/null 2>&1
wait_for "document.querySelectorAll('$SBOXES').length === $nboxes + 1" "one more box in the Source tab"
expect_text "$STOOLBAR" "Unsaved changes."
ab eval "$NAVLATEST; 0" >/dev/null 2>&1
wait_for "window.__asked === 1" "the nav bar click to ask"
expect_eval "location.pathname" "/patch/$MINE_SEO" "a dismissed prompt still left the patch page"
expect_text "$STOOLBAR" "Unsaved changes."
ab screenshot "$OUT/nav-guard-stayed.png" >/dev/null 2>&1
# Accepted: the same click leaves.
ab eval "window.__answer = true; $NAVLATEST; 0" >/dev/null 2>&1
wait_for "location.pathname.endsWith('/patches/latest')" "the accepted nav bar click to leave"
expect_eval "window.__asked" "2" "the prompt was not asked once more"
check_errors

step="New Pd patch: create from My Patches and open the editor (B24 L4)"
NEWNAME="Flow New Pd Patch"
NEWSEO="Flow_New_Pd_Patch"
visit "patches/my-patches"
wait_for "[...document.querySelectorAll('button.new-pd-patch-tile')].length === 1" "the New Pd patch entry"
expect_eval "document.querySelectorAll('a[href=\"/create-patch\"]').length" "1" "the Create patch tile is gone"
ab click 'button.new-pd-patch-tile' >/dev/null 2>&1 || fail "could not open the New Pd patch dialog"
wait_for "document.querySelector('.new-pd-patch-dialog') !== null" "the New Pd patch dialog"
ab screenshot "$OUT/new-pd-patch-dialog.png" >/dev/null 2>&1
# a blank name is a field error and creates nothing
ab click '.new-pd-patch-dialog button[type=submit]' >/dev/null 2>&1 || fail "could not press Create"
wait_for "document.querySelector('.new-pd-patch-field-error') !== null" "the field error for a blank name"
ab fill '#new-pd-patch-name' "$NEWNAME" >/dev/null 2>&1 || fail "could not type the patch name"
ab click '.new-pd-patch-dialog button[type=submit]' >/dev/null 2>&1 || fail "could not press Create"
ab wait --url "**/patch/$NEWSEO/editor" >/dev/null 2>&1 || fail "Create did not open /patch/$NEWSEO/editor"
wait_for "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save')" "the new patch's editor"
expect_no_text '.pd-editor-toolbar' "Read only"
expect_eval "document.querySelectorAll('$BOXES').length" "0" "the new patch's canvas is not empty"
ab screenshot "$OUT/new-pd-patch-editor.png" >/dev/null 2>&1
NEWINFO=$(curl -fsS -m 5 "$SITE/api/patch/?seoName=$NEWSEO" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).result;console.log(r._id+" "+r.compilationType+" "+r.published)})') \
  || fail "cannot read the new patch"
printf '%s\n' "$NEWINFO" > "$OUT/new-pd-patch.txt"
set -- $NEWINFO
[ "$2" = pdlang ] || fail "the new patch is $2, expected pdlang"
[ "$3" = false ] || fail "the new patch is published ($3)"
curl -fsS -m 5 -o "$OUT/new-main.pd" "$SITE/api/patch/$1/files/main.pd" || fail "cannot read the new patch's main.pd"
printf '#N canvas 0 50 450 300 12;\n' | cmp -s - "$OUT/new-main.pd" || fail "the new patch's main.pd is not the empty canvas"
check_errors

step="New Pd patch: a taken name is a field error"
visit "patches/my-patches"
wait_for "document.querySelector('button.new-pd-patch-tile') !== null" "the New Pd patch entry"
ab click 'button.new-pd-patch-tile' >/dev/null 2>&1 || fail "could not open the New Pd patch dialog"
wait_for "document.querySelector('.new-pd-patch-dialog') !== null" "the New Pd patch dialog"
ab fill '#new-pd-patch-name' "$NEWNAME" >/dev/null 2>&1 || fail "could not type the patch name"
ab click '.new-pd-patch-dialog button[type=submit]' >/dev/null 2>&1 || fail "could not press Create"
wait_for "document.querySelector('.new-pd-patch-field-error') !== null" "the taken-name field error"
expect_text '.new-pd-patch-field-error' "Patch name already taken."
expect_eval "location.pathname" "/patches/my-patches" "a taken name left My Patches"
ab screenshot "$OUT/new-pd-patch-taken.png" >/dev/null 2>&1
# the API's refusal is a console error of the failed request
check_errors "Failed to load resource"

step="signed in, another user's patch: read-only"
visit "patch/$OTHER_SEO/editor"
wait_editor
expect_text '.pd-editor-toolbar' "Read only: this is not your patch."
expect_eval "[...document.querySelectorAll('.pd-editor-toolbar button')].map(b => b.textContent.trim()).join('|')" \
  "Run" "another user's patch shows more than Run"
check_errors

step="signed out again: read-only with the edit"
logout_status=$(ab eval "fetch('/api/logout',{method:'POST',headers:{'X-Requested-With':'XMLHttpRequest'},credentials:'include'}).then(r=>r.status)" 2>&1)
printf '%s' "$logout_status" | grep -q '204' || fail "logout did not return 204 (got: $logout_status)"
visit "$EDITOR"
wait_editor
expect_text '.pd-editor-toolbar' "Read only: sign in as the author to edit."
expect_text "$CANVAS" "print $MARK"
expect_eval "[...document.querySelectorAll('.pd-editor-toolbar button')].some(b => b.textContent.trim() === 'Save')" "false" "Save shown after logout"
# Without a session the API refuses a write, whatever the page shows.
put_status=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X PUT -H 'X-Requested-With: XMLHttpRequest' -H 'If-Match: *' \
  --data-binary @"$OUT/before.pd" "$FILE_URL")
[ "$put_status" = 401 ] || [ "$put_status" = 403 ] || fail "an anonymous PUT answered $put_status"
check_errors

# =========================================================================================
if [ $status -eq 0 ]; then
  echo "pd-editor-flow ok (screenshots: $OUT/signed-out.png, $OUT/source-signed-out.png, $OUT/saved.png, $OUT/reloaded.png, $OUT/source-signed-in.png, $OUT/source-saved.png)"
else
  echo "pd-editor-flow FAILED (screenshots in $OUT)"
fi
exit $status
