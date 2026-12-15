#!/bin/sh
# deploy/ship.sh and deploy/upgrade.sh, offline (docker, curl and ssh stubbed; docs/deploy.md):
#   ship.sh unpacks the commit's tracked files (never an env file) into releases/<commit> with RELEASE, refuses to
#   overwrite it, and refuses unsafe host and path names;
#   upgrade.sh's check mode makes no change, and stops on a missing toolchain image or an unsafe DATA_DIR;
#   --apply backs up first, keeps the running images, runs the steps in order and records the release;
#   it stops without recording on a failed data check or a port published beyond web on WEB_BIND;
#   --rollback restores the kept images and the env file and starts the old release without a build.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
work=$root/build/deploy-scripts
rm -rf "$work"; mkdir -p "$work/bin" "$work/host" || exit 2
fail() { echo "55-deploy-scripts: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }
log=$work/calls.log

cat > "$work/bin/docker" <<'EOF'
#!/bin/sh
echo "docker $*" >> "$STUB_LOG"
case "$1" in
  info) case "$*" in *DockerRootDir*) echo "$STUB_DIR" ;; esac; exit 0 ;;
  tag) case "$*" in *"tag sha256:running "*) [ -n "${STUB_TAG_ID_FAIL:-}" ] && exit 1 ;; esac; exit 0 ;;
  create) echo probe1; exit 0 ;;
  rm) exit 0 ;;
  exec) case "$*" in *mongodump*) printf 'dump' ;; esac; exit 0 ;;
  ps) printf '%s\n' "${STUB_PORTS:-p-web 127.0.0.1:18080->8080/tcp}" "p-api 8080/tcp" "p-mongo 27017/tcp"; exit 0 ;;
  image) case "$*" in *"${STUB_MISSING:-none}"*) exit 1 ;; esac; exit 0 ;;
  inspect) case "$*" in *State.Running*) echo true ;; *Config.Image*) for a; do :; done; echo "$a:latest" ;;
    *'{{.Image}}'*probe1*) echo "${STUB_PROBE_ID:-sha256:running}" ;; *'{{.Image}}'*) echo sha256:running ;; esac; exit 0 ;;
  compose)
    case "$*" in
      *"compose version"*) exit 0 ;;
      *upgrade-check.js*--compare*) [ -n "${STUB_COMPARE_FAIL:-}" ] && { echo "RESULT FAILED"; exit 1; }; echo "RESULT ok" ;;
      *upgrade-check.js*) echo "RESULT ok" ;;
    esac
    exit 0 ;;
esac
exit 0
EOF
cat > "$work/bin/curl" <<'EOF'
#!/bin/sh
echo "curl $*" >> "$STUB_LOG"
case "$*" in *http_code*) printf 200 ;; *) printf '{"count":3,"patches":[]}' ;; esac
EOF
cat > "$work/bin/ssh" <<'EOF'
#!/bin/sh
shift; exec sh -c "$1"
EOF
chmod +x "$work/bin/"*
PATH="$work/bin:$PATH" STUB_LOG=$log STUB_DIR=$work; export PATH STUB_LOG STUB_DIR

# ---- ship.sh ----
# The working tree as a commit of its own (a temporary index; no ref, the repository's index is not touched), so the
# check covers uncommitted scripts too.
cp "$(git rev-parse --git-path index)" "$work/index" || fail "no index"
GIT_INDEX_FILE=$work/index; export GIT_INDEX_FILE
git add -A && tree=$(git write-tree) || fail "no tree"
unset GIT_INDEX_FILE
commit=$(echo "55-deploy-scripts" | git commit-tree "$tree" -p HEAD) || fail "no commit"
SSH=ssh deploy/ship.sh --commit "$commit" --dry-run localhost "$work/host" > "$work/ship.out" 2>&1 || { cat "$work/ship.out"; fail "ship.sh --dry-run"; }
[ -e "$work/host/releases" ] && fail "ship.sh --dry-run copied"
SSH=ssh deploy/ship.sh --commit "$commit" localhost "$work/host" > "$work/ship.out" 2>&1 || { cat "$work/ship.out"; fail "ship.sh"; }
rel=$work/host/releases/$commit
[ "$(cat "$rel/RELEASE")" = "$commit" ] || fail "no RELEASE in $rel"
[ -x "$rel/deploy/upgrade.sh" ] || fail "the release lacks deploy/upgrade.sh"
[ "$(cd "$rel" && find . -type f ! -name RELEASE | wc -l | tr -d ' ')" = "$(git ls-tree -r --name-only "$commit" | wc -l | tr -d ' ')" ] ||
  fail "the release does not hold exactly the commit's files"
[ -e "$rel/deploy/.env" ] && fail "the release has an env file"
ok "ship.sh unpacks the commit with RELEASE"
SSH=ssh deploy/ship.sh --commit "$commit" localhost "$work/host" > /dev/null 2>&1 && fail "ship.sh overwrote a release"
ok "ship.sh does not overwrite a release"
SSH=ssh deploy/ship.sh localhost "$work/host;touch x" > /dev/null 2>&1 && fail "ship.sh took an unsafe path"
SSH=ssh deploy/ship.sh 'h;id' "$work/host" > /dev/null 2>&1 && fail "ship.sh took an unsafe host"
ok "ship.sh refuses unsafe names"

# ---- upgrade.sh ----
# An env file of the running (old) stack, outside the release, as the 19 November make-env.sh wrote it.
old=$work/old-site
mkdir -p "$old/deploy" "$work/data" "$work/backups"
env=$old/deploy/.env
cat > "$env" <<EOF
COMPOSE_PROJECT_NAME=p
WEB_BIND=127.0.0.1
WEB_PORT=18080
PUBLIC_BASE_URL=https://old.example.org
SESSION_SECRET=keep-me
DATA_DIR=$work/data
OPL_UID=1234
OPL_GID=100
OWLPROGRAM_IMAGE=ghcr.io/rebeltechnology/owlprogram@sha256:1feb17cd1283b4219f9b525025edb5824d4512971199e7fb00f8f1bdc285cd2d
COMPILER_IMAGE=opl-compiler:0.1.0
EOF
chmod 600 "$env"
cp -p "$env" "$work/env.orig"
up() { MIN_FREE_GB=0 HOME=$work "$rel/deploy/upgrade.sh" "$@"; }
mutating='compose.* (build|up|down|run)|docker exec|docker tag'

: > "$log"
up --env-file "$env" > "$work/check.out" 2>&1 || { cat "$work/check.out"; fail "check mode failed"; }
grep -E -q "$mutating" "$log" && { grep -E "$mutating" "$log"; fail "check mode changed something"; }
cmp -s "$env" "$work/env.orig" || fail "check mode changed the env file"
ok "check mode reads only"

. compiler/image.conf
(STUB_MISSING=$OWLPROGRAM_IMAGE_OWL3 up --env-file "$env" > "$work/missing.out" 2>&1) && fail "a missing toolchain image passed"
grep -q "toolchain image" "$work/missing.out" || fail "no word of the missing image"
sed "s|^DATA_DIR=.*|DATA_DIR=$rel/deploy/data|" "$env" > "$work/env.inside"; chmod 600 "$work/env.inside"; mkdir -p "$rel/deploy/data"
up --env-file "$work/env.inside" > "$work/inside.out" 2>&1 && fail "a DATA_DIR inside the release passed"
rmdir "$rel/deploy/data"
ok "check mode stops on a missing image and on DATA_DIR inside the release"

: > "$log"
(STUB_COMPARE_FAIL=1 up --env-file "$env" --apply > "$work/cmpfail.out" 2>&1) && fail "a failed data check passed"
[ -e "$env.release" ] && fail "a failed upgrade was recorded"
grep -q -- "--rollback" "$work/cmpfail.out" || fail "no rollback hint after a failure"
cp -p "$work/env.orig" "$env"; rm -f "$env.before-upgrade"
(STUB_PORTS='p-web 0.0.0.0:18080->8080/tcp' up --env-file "$env" --apply > "$work/ports.out" 2>&1) && fail "web published on 0.0.0.0 passed"
(STUB_PORTS='p-mongo 127.0.0.1:27017->27017/tcp' up --env-file "$env" --apply > "$work/ports2.out" 2>&1) && fail "mongo publishing passed"
[ -e "$env.release" ] && fail "an exposed upgrade was recorded"
ok "--apply stops on a failed data check and on extra exposure, without recording"

cp -p "$work/env.orig" "$env"; rm -f "$env.before-upgrade"
: > "$log"
up --env-file "$env" --apply > "$work/apply.out" 2>&1 || { cat "$work/apply.out"; fail "--apply failed"; }
[ "$(cat "$env.release")" = "$commit" ] || fail "the release was not recorded"
b=$(ls -d "$work"/opl-backups/*/ | tail -n 1)
[ -s "$b/owl.archive.gz" ] && [ -f "$b/env" ] || fail "no backup in $b"
grep -q '^SESSION_SECRET=keep-me$' "$env" && grep -q '^OWLPROGRAM_IMAGE_OWL3=' "$env" || fail "the env file was not upgraded"
[ -f "$env.before-upgrade" ] || fail "no $env.before-upgrade"
order=$(while IFS= read -r line; do
  case "$line" in
    (*mongodump*) printf 'dump ' ;;
    (*"tag sha256:running p-web:rollback"*) printf 'keep ' ;;
    (*"upgrade-check.js --save"*) printf 'save ' ;;
    (*"upgrade-check.js --compare"*) printf 'compare ' ;;
    (*"compose "*" up -d"*) printf 'up ' ;;
    (*"compose "*" build") printf 'build ' ;;
  esac
done < "$log")
[ "$order" = "dump keep build save up compare " ] || fail "steps out of order: $order"
ok "--apply backs up, keeps the images, then builds, checks, replaces and checks again"


: > "$log"
up --env-file "$env" --rollback "$old" > "$work/rollback.out" 2>&1 && fail "--rollback into a directory with no compose file passed"
cp -R "$rel/deploy" "$old/"
up --env-file "$env" --rollback "$old" > "$work/rollback.out" 2>&1 || { cat "$work/rollback.out"; fail "--rollback failed"; }
cmp -s "$env" "$work/env.orig" || fail "--rollback did not restore the env file"
grep -q 'docker tag p-web:rollback p-web:latest' "$log" || fail "--rollback did not restore the kept web image"
grep -q 'up -d --no-build' "$log" || fail "--rollback rebuilt although the images were kept"
ok "--rollback restores the env file and the kept images"

# The containerd image store: the container's image id is not one docker tag accepts. The name it was started from is
# kept when it still is the running image, and the upgrade stops before changing anything when it is not.
cp -p "$work/env.orig" "$env"; rm -f "$env.before-upgrade" "$env.release"
: > "$log"
STUB_TAG_ID_FAIL=1 up --env-file "$env" --apply > "$work/apply-ctr.out" 2>&1 || { cat "$work/apply-ctr.out"; fail "--apply failed with the containerd image store"; }
grep -q 'docker tag p-web:latest p-web:rollback' "$log" && grep -q 'docker tag p-api:latest p-api:rollback' "$log" ||
  fail "the images were not kept by name"
cp -p "$work/env.orig" "$env"; rm -f "$env.before-upgrade" "$env.release"
: > "$log"
STUB_TAG_ID_FAIL=1 STUB_PROBE_ID=sha256:rebuilt up --env-file "$env" --apply > "$work/apply-moved.out" 2>&1 &&
  fail "--apply went on although the tag is no longer the running image"
grep -q 'no longer the image' "$work/apply-moved.out" || fail "no reason given for a moved tag"
grep -q 'compose.* build' "$log" && fail "it built after refusing to keep the images"
cmp -s "$env" "$work/env.orig" || fail "the env file changed although nothing should have"
ok "--apply keeps the images by name on the containerd image store, and stops when the name moved"

rm -rf "$work"
echo "55-deploy-scripts: ok"
