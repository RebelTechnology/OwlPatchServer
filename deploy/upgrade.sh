#!/bin/sh
# Moves the running production stack to this checkout (docs/upgrade.md, steps 2 to 7), or back to an older one.
# Run it on the host from the new release directory (deploy/ship.sh puts one there). See docs/deploy.md.
#
#   deploy/upgrade.sh --env-file FILE                       check only: reads, changes nothing (the default)
#   deploy/upgrade.sh --env-file FILE --apply [--backup-dir DIR]
#   deploy/upgrade.sh --env-file FILE --rollback OLD_DIR    back to the release in OLD_DIR
#
#   --env-file FILE    the running stack's env file (deploy/.env of the checkout it was started from)
#   --backup-dir DIR   where the backups go [$HOME/opl-backups]; each run writes DIR/<UTC time>-<commit>/
#   MIN_FREE_GB        free space the checks require on docker's disk and on DATA_DIR's [10]
#
# --apply runs the checks, then: a mongodump and a copy of the env file into the backup directory;
# deploy/upgrade-env.sh; compose build (the site stays up); migrate/upgrade-check.js --save; compose up --wait;
# upgrade-check.js --compare; the smoke requests on 127.0.0.1; a check that web is the only service publishing a port,
# on WEB_BIND. It stops at the first failure and prints the rollback command. On success it records the release in
# <env file>.release (the previous one in <env file>.release.previous).
#
# --rollback stops the stack, restores <env file>.before-upgrade (written by upgrade-env.sh) and starts the release
# in OLD_DIR on it, with the web and api images --apply kept as <project>-web:rollback and -api:rollback (rebuilt
# from OLD_DIR when they are not there). The database is not restored (docs/upgrade.md, "Rollback").
set -u
usage() { echo "usage: deploy/upgrade.sh --env-file FILE [--apply [--backup-dir DIR] | --rollback OLD_DIR]" >&2; exit 2; }

mode=check
env_file=
backup_root=${HOME:-/tmp}/opl-backups
old_dir=
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) [ $# -ge 2 ] || usage; env_file=$2; shift 2 ;;
    --apply) mode=apply; shift ;;
    --rollback) [ $# -ge 2 ] || usage; mode=rollback; old_dir=$2; shift 2 ;;
    --backup-dir) [ $# -ge 2 ] || usage; backup_root=$2; shift 2 ;;
    *) usage ;;
  esac
done
[ -n "$env_file" ] || usage
[ -f "$env_file" ] || { echo "upgrade.sh: $env_file not found" >&2; exit 2; }
env_file=$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")
cd "$(dirname "$0")/.." || exit 2
here=$(pwd)

say() { echo "upgrade.sh: $*"; }
fail() { echo "upgrade.sh: FAILED: $*" >&2; exit 1; }
value() { sed -n "s/^$1=//p" "$env_file" | head -n 1; }
compose() { deploy/compose.sh --env-file "$env_file" -f deploy/docker-compose.yml "$@"; }

release_of() { # release_of DIR: the commit a release directory holds
  if [ -f "$1/RELEASE" ]; then head -n 1 "$1/RELEASE"
  elif git -C "$1" rev-parse HEAD >/dev/null 2>&1; then git -C "$1" rev-parse HEAD
  else echo unknown; fi
}

project=$(value COMPOSE_PROJECT_NAME)
data_dir=$(value DATA_DIR)
bind=$(value WEB_BIND)
port=$(value WEB_PORT)
[ -n "$project" ] || fail "$env_file has no COMPOSE_PROJECT_NAME"
[ -n "$port" ] || fail "$env_file has no WEB_PORT"
case "$bind" in ''|0.0.0.0) host=127.0.0.1 ;; *) host=$bind ;; esac
base="http://$host:$port"
release=$(release_of "$here")

if [ "$mode" = rollback ]; then
  [ -d "$old_dir/deploy" ] || fail "$old_dir is not a release directory"
  [ -f "$env_file.before-upgrade" ] || fail "no $env_file.before-upgrade to go back to"
  say "rollback to $(release_of "$old_dir") in $old_dir"
  # Both compose files call the images <project>-web:latest and -api:latest, which now hold the new code: put back
  # the ones --apply kept (<project>-web:rollback), else rebuild them from the old sources.
  build=--build
  if docker image inspect "$project-web:rollback" "$project-api:rollback" >/dev/null 2>&1; then
    docker tag "$project-web:rollback" "$project-web:latest" && docker tag "$project-api:rollback" "$project-api:latest" ||
      fail "could not restore the kept images"
    build=--no-build
  fi
  compose down --remove-orphans || fail "compose down failed"
  cp -p "$env_file.before-upgrade" "$env_file" || fail "could not restore the env file"
  (cd "$old_dir" && deploy/compose.sh --env-file "$env_file" -f deploy/docker-compose.yml up -d $build --wait --wait-timeout 900) ||
    fail "the old release did not start; see docker ps"
  code=$(curl -sS -m 30 -o /dev/null -w '%{http_code}' "$base/api/me") || code=none
  [ "$code" = 200 ] || fail "after the rollback /api/me answers $code"
  [ -f "$env_file.release" ] && mv "$env_file.release" "$env_file.release.rolled-back"
  release_of "$old_dir" > "$env_file.release"
  say "rolled back; the site answers"
  exit 0
fi

# ---- checks (read only) ----
say "release $release in $here; stack $project, env $env_file"
problems=0
problem() { echo "upgrade.sh: problem: $*" >&2; problems=$((problems + 1)); }

perm=$(ls -l "$env_file" | cut -c1-10)
[ "$perm" = "-rw-------" ] || problem "$env_file is $perm, not -rw------- (it holds the secrets)"
case "$data_dir" in
  /*) [ -d "$data_dir" ] || problem "DATA_DIR $data_dir does not exist" ;;
  *) problem "DATA_DIR '$data_dir' is not an absolute path" ;;
esac
case "$data_dir/" in "$here"/*) problem "DATA_DIR is inside this release directory; keep it outside the releases" ;; esac

docker info >/dev/null 2>&1 || fail "docker does not answer"
compose version >/dev/null 2>&1 || problem "no Docker Compose v2 (deploy/compose.sh)"

. compiler/image.conf
for img in "$OWLPROGRAM_IMAGE_OWL2" "$OWLPROGRAM_IMAGE_OWL3"; do
  docker image inspect "$img" >/dev/null 2>&1 ||
    problem "toolchain image $img is not on this host (docs/upgrade.md, step 1)"
done

min=${MIN_FREE_GB:-10}
free_gb() { df -Pk "$1" 2>/dev/null | awk 'NR == 2 { printf "%d", $4 / 1048576 }'; }
docker_root=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)
for dir in "$docker_root" "$data_dir"; do
  [ -d "$dir" ] || continue
  gb=$(free_gb "$dir")
  [ -n "$gb" ] && [ "$gb" -lt "$min" ] && problem "$gb GB free on $dir; need $min (docker image prune -f?)"
done

running=$(docker inspect --format '{{.State.Running}}' "$project-mongo" 2>/dev/null)
[ "$running" = true ] || problem "$project-mongo is not running: this script upgrades a running stack"
previous=unknown
[ -f "$env_file.release" ] && previous=$(head -n 1 "$env_file.release")
say "running now: ${previous}"
[ "$previous" = "$release" ] && say "note: $release is already the recorded release"

[ "$problems" -eq 0 ] || fail "$problems problem(s); nothing was changed"
say "checks ok"
[ "$mode" = apply ] || { say "check only; run again with --apply to upgrade"; exit 0; }

# ---- apply ----
rollback_hint() {
  echo "upgrade.sh: to go back: deploy/upgrade.sh --env-file $env_file --rollback <the previous release directory>" >&2
  echo "upgrade.sh: the backup is $backup" >&2
}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=$backup_root/$stamp-$(printf '%.12s' "$release")
umask 077
mkdir -p "$backup" || fail "cannot create $backup"

say "1/7 back up the database and the env file to $backup"
docker exec "$project-mongo" mongodump --db owl --archive --gzip > "$backup/owl.archive.gz" 2> "$backup/mongodump.log" ||
  fail "mongodump failed (see $backup/mongodump.log); nothing was changed"
[ -s "$backup/owl.archive.gz" ] || fail "the database backup is empty; nothing was changed"
cp -p "$env_file" "$backup/env" || fail "could not copy the env file"
[ -f "$env_file.release" ] && cp -p "$env_file.release" "$backup/release.previous"
# Keep the running web and api images: the build replaces <project>-*:latest, which a rollback would otherwise reuse.
# A container names its image by id. With the containerd image store that id can be one `docker tag` does not accept;
# then keep the name the container was started from, but only if a container made from that name now records the same
# id, i.e. the name still is the running image (a rebuild since the start would make it another one).
keep_image() { # container, new tag
  kept=$(docker inspect --format '{{.Image}}' "$1" 2>/dev/null) && [ -n "$kept" ] || return 1
  docker tag "$kept" "$2" 2>/dev/null && return 0
  ref=$(docker inspect --format '{{.Config.Image}}' "$1" 2>/dev/null) && [ -n "$ref" ] || return 1
  probe=$(docker create "$ref" 2>/dev/null) && [ -n "$probe" ] || return 1
  same=$(docker inspect --format '{{.Image}}' "$probe" 2>/dev/null)
  docker rm "$probe" >/dev/null 2>&1
  [ "$same" = "$kept" ] || { echo "upgrade.sh: $ref is no longer the image $1 runs ($kept)" >&2; return 1; }
  docker tag "$ref" "$2"
}
for svc in web api; do
  [ "$(docker inspect --format '{{.State.Running}}' "$project-$svc" 2>/dev/null)" = true ] ||
    fail "$project-$svc is not running; nothing was changed"
  keep_image "$project-$svc" "$project-$svc:rollback" || fail "could not keep the $svc image; nothing was changed"
done

count() { curl -fsS -m 120 "$base/api/patches" | sed -n 's/^{"count":\([0-9][0-9]*\).*/\1/p'; }
listed=$(count)
[ -n "$listed" ] || fail "the running site's /api/patches gave no count; nothing was changed"
say "the running site lists $listed patches"

say "2/7 update the env file"
deploy/upgrade-env.sh "$env_file" || fail "upgrade-env.sh failed; the env file is unchanged"

say "3/7 build the images (the site stays up)"
compose build > "$backup/build.log" 2>&1 || { tail -n 30 "$backup/build.log" >&2; rollback_hint; fail "compose build failed; the running containers are untouched"; }

check() { compose run --rm --no-deps -T -v "$here/migrate:/migrate:ro" -v "$backup:/out" api node /migrate/upgrade-check.js "$@"; }
say "4/7 save the state of the data"
check --save /out/before.json > "$backup/check-before.log" 2>&1
grep -q '^RESULT ok' "$backup/check-before.log" || { tail -n 20 "$backup/check-before.log" >&2; rollback_hint; fail "upgrade-check --save"; }

say "5/7 replace the containers"
compose up -d --build --remove-orphans --wait --wait-timeout 900 > "$backup/up.log" 2>&1 ||
  { tail -n 30 "$backup/up.log" >&2; rollback_hint; fail "compose up"; }

say "6/7 verify the data"
check --compare /out/before.json > "$backup/check-after.log" 2>&1
grep -E '^(patches|users|RESULT)' "$backup/check-after.log"
grep -q '^RESULT ok' "$backup/check-after.log" || { rollback_hint; fail "upgrade-check --compare (see $backup/check-after.log)"; }

say "7/7 verify the site and its exposure"
for path in / /api/me; do
  code=$(curl -sS -m 30 -o /dev/null -w '%{http_code}' "$base$path") || code=none
  [ "$code" = 200 ] || { rollback_hint; fail "$path answers $code"; }
done
now=$(count)
[ "$now" = "$listed" ] || { rollback_hint; fail "the site lists ${now:-no} patches, $listed before"; }
# Only web publishes, and only on WEB_BIND (127.0.0.1 unless the operator chose otherwise).
docker ps --filter "label=com.docker.compose.project=$project" --format '{{.Names}} {{.Ports}}' > "$backup/ports.txt"
while read -r name ports; do
  [ -n "$ports" ] || continue
  case "$ports" in *'->'*) ;; *) continue ;; esac  # exposed but not published
  [ "$name" = "$project-web" ] || { rollback_hint; fail "$name publishes $ports; only web may"; }
  echo "$ports" | tr ',' '\n' | grep -- '->' | grep -v -q "^ *${bind:-127.0.0.1}:" &&
    { rollback_hint; fail "web publishes $ports, not only on ${bind:-127.0.0.1}"; }
done < "$backup/ports.txt"
case "${bind:-127.0.0.1}" in 127.*|::1) ;; *) say "note: web publishes on $bind, not loopback" ;; esac

[ -f "$env_file.release" ] && cp -p "$env_file.release" "$env_file.release.previous"
echo "$release" > "$env_file.release"
say "done: $release is live ($listed patches); the backup is $backup"
