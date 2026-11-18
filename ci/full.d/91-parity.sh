#!/bin/sh
# DEL6 parity: the migration for real, on a fresh production stack (deploy/docker-compose.yml with the mock OIDC
# provider), then the parity check through the one published port.
#
#   1. bring the stack up from nothing (session-named compose project, free 127.0.0.1 port, data under build/);
#   2. dry run of migrate/migrate.js in the API container against the empty database: nothing written;
#   3. --apply; then --apply again, which must change nothing (changes=0), and a dry run that agrees;
#   4. migrate/parity.js: lists, every patch page, every source, every build, then a sample recompiles through
#      the compiler container (one compile at a time).
#
# MIGRATE_SOURCE: the data to migrate, in the layout of migrate/README.md [migrate/fixtures/synthetic]. It is
# bind-mounted into the API container, so it must be inside this worktree (copy the operator's data to, e.g.,
# build/live-data). PARITY_COMPILE: how many patches to recompile [2]. Removes its containers, networks, the images
# it built and its data, also on failure. Slow (images, compiles): full gate only. Needs docker, node, python3.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
for tool in docker node python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "91-parity: $tool not found" >&2; exit 1; }
done

src=${MIGRATE_SOURCE:-migrate/fixtures/synthetic}
case "$src" in /*) ;; *) src="$root/$src" ;; esac
[ -d "$src" ] || { echo "91-parity: $src not found" >&2; exit 1; }
synthetic=0
[ "$src" = "$root/migrate/fixtures/synthetic" ] && synthetic=1
compile=${PARITY_COMPILE:-2}

name=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-par
out=build/parity
env_file=$root/$out/env
compose="deploy/compose.sh --env-file $env_file -f deploy/docker-compose.yml -f deploy/docker-compose.oidc-mock.yml"

teardown() {
  if [ -f "$env_file" ]; then
    $compose down -v --remove-orphans --timeout 5 >/dev/null 2>&1
    docker rmi -f "$name-web:latest" "$name-api:latest" >/dev/null 2>&1
  fi
  rm -rf "$out/data" "$env_file"
}
trap teardown EXIT
trap 'exit 130' INT TERM

rm -rf "$out"
mkdir -p "$out" || exit 2
fail() { echo "91-parity: $*" >&2; exit 1; }

port=$(python3 -c '
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])
') || exit 2
base="http://127.0.0.1:$port"

echo "== the stack (project $name, $base)"
COMPOSE_PROJECT_NAME=$name WEB_PORT=$port DATA_DIR=$root/$out/data \
  OIDC_WORDPRESS_ISSUER=http://127.0.0.1:4010 OIDC_WORDPRESS_CLIENT_ID=parity-test \
  OIDC_WORDPRESS_CLIENT_SECRET=$(python3 -c 'import secrets; print(secrets.token_hex(16))') \
  deploy/make-env.sh "$env_file" > /dev/null || exit 1
$compose up -d --build --wait --wait-timeout 600 > "$out/up.log" 2>&1 || {
  tail -n 40 "$out/up.log"; $compose logs --tail 20 2>&1 | tail -n 60
  fail "compose up failed"
}

# migrate <log> [args]: migrate/migrate.js in the API container, with the API's own settings (database, paths).
migrate() {
  log=$1; shift
  $compose run --rm --no-deps -T -v "$root/migrate:/migrate:ro" -v "$src:/source:ro" api \
    node /migrate/migrate.js --source /source "$@" > "$out/$log" 2>&1
  status=$?
  grep -E '^(migrate|warning|SUMMARY)' "$out/$log"
  [ "$status" -eq 0 ] || { tail -n 30 "$out/$log"; fail "migrate.js $* failed ($status)"; }
}
summary() { sed -n 's/^SUMMARY //p' "$out/$1"; }
changes() { summary "$1" | sed -n 's/.*changes=\([0-9]*\).*/\1/p'; }

echo "== dry run against the empty database"
migrate dry-run.log
[ "$(changes dry-run.log)" -gt 0 ] || fail "the dry run found nothing to do"
grep -q '^did ' "$out/dry-run.log" && fail "the dry run wrote something"
count=$(curl -sS -m 30 "$base/api/patches" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).count))')
[ "$count" = 0 ] || fail "after the dry run GET /api/patches lists $count patches"
echo "ok: the dry run wrote nothing"
if [ "$synthetic" = 1 ]; then
  summary dry-run.log | grep -q '^mode=dry-run changes=28 patch=10 user=3 file=8 build=7 warnings=3 kept=0 ' ||
    fail "the synthetic dry run is not the expected one: $(summary dry-run.log)"
fi

echo "== apply"
migrate apply.log --apply
[ "$(changes apply.log)" = "$(changes dry-run.log)" ] || fail "apply made $(changes apply.log) changes, the dry run announced $(changes dry-run.log)"

echo "== apply again: idempotent"
migrate apply2.log --apply
[ "$(changes apply2.log)" = 0 ] || { grep '^did ' "$out/apply2.log" | head -n 20; fail "the second apply changed something"; }
migrate dry-run2.log
[ "$(changes dry-run2.log)" = 0 ] || fail "a dry run after apply still finds changes"
echo "ok: a second run changes nothing"

echo "== parity, read-only checks"
parity() { # parity <log> [args]
  log=$1; shift
  node migrate/parity.js --source "$src" --base "$base" "$@" > "$out/$log" 2>&1
}
parity parity-read.log
status=$?
tail -n 20 "$out/parity-read.log"
[ "$status" -eq 0 ] || fail "the parity check failed"

if [ "$synthetic" = 1 ]; then
  echo "== the check catches a broken migration (a source gone, a build changed, a patch unpublished)"
  data=$out/data
  rm "$data/patch-files/5a1b2c3d4e5f607182930001/GainCurve.h" || exit 1
  printf 'not the live build' > "$data/build/Pd_Drone.syx" || exit 1
  docker exec "$name-mongo" mongo owl --quiet --eval 'db.patches.updateOne({ seoName: "alpha" }, { $set: { published: false } })' > /dev/null || exit 1
  if parity parity-broken.log; then
    cat "$out/parity-broken.log"; fail "the parity check passed on a broken migration"
  fi
  for want in 'GainCurve.h: 404' 'Pd_Drone): GET /api/builds/5a1b2c3d4e5f607182930003?format=sysex: 200, 18 bytes' \
    'GET /api/patches: 7 patches (count 7), expected 8; missing 5a1b2c3d4e5f607182930009' \
    'patch 5a1b2c3d4e5f607182930009 (alpha): published false, expected true'; do
    grep -qF "$want" "$out/parity-broken.log" || { cat "$out/parity-broken.log"; fail "the parity check did not report: $want"; }
  done
  echo "ok: it reports the missing source, the changed build and the unpublished patch"
  migrate repair.log --apply
  summary repair.log | grep -q '^mode=apply changes=3 patch=1 user=0 file=1 build=1 ' || fail "the repair run is not the expected one: $(summary repair.log)"
  echo "ok: running the migration again puts them back"
fi

echo "== parity, with a sample recompiled"
parity parity.log --compile "$compile" --oidc-container "$name-oidc" --syx-check compiler/test/syx.js
status=$?
grep -vE '^ok compile' "$out/parity.log" | tail -n 40
grep -E '^ok compile' "$out/parity.log"
if [ "$status" -ne 0 ]; then
  $compose logs --tail 30 api compiler 2>&1 | tail -n 60
  fail "the parity check failed"
fi
if [ "$synthetic" = 1 ]; then
  grep -q '^ok lists=10 pages=10/10 sources=9 builds=7 compiled=2$' "$out/parity.log" ||
    fail "the synthetic parity run did not check what it should: $(grep '^ok lists' "$out/parity.log")"
fi
echo "91-parity: ok"
