#!/bin/sh
# The upgrade procedure of docs/upgrade.md, on the live dump: the production stack of the code of 19 November (a
# scratch worktree of that commit under build/) is started on a copy of the live data, then upgraded to this checkout
# with the steps of the document, checked, rolled back to the old code, and upgraded again.
#
# The live dump: LIVE_DUMP, else $OPL_ROOT/opl-migration-full: mongo.archive.gz (mongodump --archive --gzip of the
# database `owl`: patches and users) and data/{patch-files,build,build-js,build-c}. It holds user data: the dump is
# read only, its files are hard-linked (never changed), and everything this script prints is a count. Skips (exit 0,
# with a message) when the dump is not on this host.
# Needs docker, node, python3, curl. Slow (images, 7000 patches): full gate only. Removes its containers, networks,
# images and data, also on failure. One stack, on a free 127.0.0.1 port, named after $OPL_SESSION.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
dump=${LIVE_DUMP:-${OPL_ROOT:+$OPL_ROOT/opl-migration-full}}
if [ -z "$dump" ] || [ ! -f "$dump/mongo.archive.gz" ] || [ ! -d "$dump/data" ]; then
  echo "95-upgrade: SKIP: no live dump at '${dump:-\$OPL_ROOT/opl-migration-full}'; nothing to upgrade on this host"
  exit 0
fi
for tool in docker node python3 curl git; do
  command -v "$tool" >/dev/null 2>&1 || { echo "95-upgrade: $tool not found" >&2; exit 1; }
done

OLD_COMMIT=${UPGRADE_FROM:-b7e65c04732516cd26a2c95bc55b3ebe1b9dd46a}  # what the live site runs
name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-upg
out=build/upgrade
old=$root/$out/old-code
data=$root/$out/data
env_file=$root/$out/env
mongo=$name-mongo
had_old_compiler=$(docker image inspect opl-compiler:0.1.0 >/dev/null 2>&1 && echo yes || echo no)

compose_old() { (cd "$old" && deploy/compose.sh --env-file "$env_file" -f deploy/docker-compose.yml "$@"); }
compose_new() { deploy/compose.sh --env-file "$env_file" -f deploy/docker-compose.yml "$@"; }

teardown() {
  if [ -f "$env_file" ]; then
    compose_new down -v --remove-orphans --timeout 5 >/dev/null 2>&1
  fi
  docker rmi -f "$name-web:latest" "$name-api:latest" >/dev/null 2>&1
  [ "$had_old_compiler" = yes ] || docker rmi -f opl-compiler:0.1.0 >/dev/null 2>&1
  git worktree remove --force "$old" >/dev/null 2>&1
  rm -rf "$out"
  git worktree prune
}
trap teardown EXIT
trap 'exit 130' INT TERM
fail() { echo "95-upgrade: $*" >&2; exit 1; }

rm -rf "$out"; mkdir -p "$out" || exit 2
git cat-file -e "$OLD_COMMIT^{commit}" 2>/dev/null || fail "the commit $OLD_COMMIT is not in this repository"
git worktree add --detach "$old" "$OLD_COMMIT" > "$out/worktree.log" 2>&1 || { cat "$out/worktree.log"; fail "no worktree of $OLD_COMMIT"; }
port=$(python3 -c '
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])
') || exit 2
base="http://127.0.0.1:$port"

echo "== the old code ($(git -C "$old" log -1 --format='%h %cs')): its stack on the live data"
(cd "$old" && COMPOSE_PROJECT_NAME=$name WEB_PORT=$port DATA_DIR=$data deploy/make-env.sh "$env_file" > /dev/null) || fail "the old make-env.sh failed"
cp "$env_file" "$out/env.old"
# The data directories are the live host's: hard links, so nothing is copied and the dump is not changed.
for d in patch-files build build-js build-c; do
  mkdir -p "$data/$d"
  find "$dump/data/$d" -mindepth 1 -maxdepth 1 -exec cp -Rpl -t "$data/$d" {} + 2>/dev/null ||
    find "$dump/data/$d" -mindepth 1 -maxdepth 1 -exec cp -Rp -t "$data/$d" {} + || fail "could not stage data/$d"
done
rmdir "$data/pdlang" 2>/dev/null
compose_old up -d --build --wait --wait-timeout 900 > "$out/up-old.log" 2>&1 || { tail -n 30 "$out/up-old.log"; fail "the old stack did not start"; }
docker exec -i "$mongo" mongorestore --gzip --archive --drop --nsInclude 'owl.*' < "$dump/mongo.archive.gz" > "$out/restore.log" 2>&1 ||
  { tail -n 5 "$out/restore.log"; fail "mongorestore failed"; }
compose_old restart api > /dev/null 2>&1
i=0; until curl -fsS -m 5 -o /dev/null "$base/api/me"; do i=$((i + 1)); [ "$i" -ge 60 ] && fail "the old API did not come back"; sleep 1; done

jget() { curl -sS -m 60 "$base$1"; }
count() { jget /api/patches | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).count))'; }
status() { curl -sS -m 60 -o /dev/null -w '%{http_code}' "$base$1"; }
expect() { [ "$2" = "$3" ] || fail "$1: got '$2', expected '$3'"; echo "ok: $1"; }
# A published patch with a SysEx build on disk: its build is served before and after.
sample=$(docker exec "$mongo" mongo owl --quiet --eval 'db.patches.find({published: true}, {seoName: 1}).forEach(function (p) { print(p._id + " " + p.seoName); })' |
  while read -r id seo; do [ -f "$data/build/$seo.syx" ] && { echo "$id"; break; }; done)
[ -n "$sample" ] || fail "no published patch with a build in the dump"
smoke() { # smoke <label>
  expect "$1: the site" "$(status /)" 200
  expect "$1: /api/me" "$(status /api/me)" 200
  expect "$1: the list has $listed patches" "$(count)" "$listed"
  expect "$1: a patch page" "$(status "/api/patch/$sample")" 200
  expect "$1: its SysEx build" "$(status "/api/builds/$sample?format=sysex")" 200
}
listed=$(count)
smoke "the old code"

echo "== the procedure (docs/upgrade.md): back up"
docker exec "$mongo" mongodump --db owl --archive --gzip > "$out/backup.archive.gz" 2> "$out/backup.log" || fail "mongodump failed"
[ -s "$out/backup.archive.gz" ] || fail "the backup is empty"

check() { # check <args>: migrate/upgrade-check.js in the new API image, against the running database
  compose_new run --rm --no-deps -T -v "$root/migrate:/migrate:ro" -v "$root/$out:/out" api node /migrate/upgrade-check.js "$@" 2>&1 | grep -v -e DeprecationWarning -e 'trace-deprecation'
}

upgrade() { # upgrade <label>: steps 2 to 6 of the document
  deploy/upgrade-env.sh "$env_file" || fail "$1: upgrade-env.sh failed"
  compose_new build > "$out/build.log" 2>&1 || { tail -n 30 "$out/build.log"; fail "$1: compose build failed"; }
  check --save /out/before.json > "$out/check-before.log"; cat "$out/check-before.log" | grep -E '^(collections|patches|note|RESULT)'
  grep -q '^RESULT ok' "$out/check-before.log" || fail "$1: the data was not readable before the upgrade"
  compose_new up -d --build --remove-orphans --wait --wait-timeout 900 > "$out/up-new.log" 2>&1 || { tail -n 30 "$out/up-new.log"; fail "$1: compose up failed"; }
  check --compare /out/before.json > "$out/check-after.log"; cat "$out/check-after.log"
  grep -q '^RESULT ok' "$out/check-after.log" || fail "$1: the data does not match what the new code expects"
  smoke "$1"
}

echo "== upgrade"
upgrade "the new code"
for service in compiler compiler-owl3 web api mongo; do
  [ "$(docker inspect --format '{{.State.Health.Status}}' "$name-$service")" = healthy ] || fail "$name-$service is not healthy"
done
echo "ok: every service is healthy"
# The compilers answer, each on its own platform.
for platform in compiler compiler-owl3; do
  docker exec "$name-api" node -e "fetch('http://$platform:8080/health').then(r => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))" ||
    fail "$platform does not answer"
done
echo "ok: both compilers answer"

echo "== rollback to the old code"
# --build: both compose files name the images <project>-web:latest and -api:latest; without it the old compose file
# would start the new images again (docs/upgrade.md, "Rollback").
compose_new down --remove-orphans --timeout 5 > /dev/null 2>&1 || fail "compose down failed"
cp "$env_file.before-upgrade" "$env_file" || fail "no env file to go back to"
compose_old up -d --build --wait --wait-timeout 900 > "$out/up-rollback.log" 2>&1 || { tail -n 30 "$out/up-rollback.log"; fail "the old stack did not come back"; }
i=0; until curl -fsS -m 5 -o /dev/null "$base/api/me"; do i=$((i + 1)); [ "$i" -ge 60 ] && fail "the rolled-back API did not answer"; sleep 1; done
smoke "rolled back"

echo "== upgrade again"
upgrade "upgraded again"
echo "95-upgrade: ok"
