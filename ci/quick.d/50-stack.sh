#!/bin/sh
# Local stack: brings up Mongo and the API (deploy/docker-compose.dev.yml), seeds Mongo
# (test/seed/seed.js, with the Pd seed's files in the API's upload storage), checks that GET /patches on
# 127.0.0.1 answers with the seeded count and every Pd seed file comes back byte-identical
# (test/seed/check-pd-seed.js),
# and tears everything down, also on failure. Needs docker. STACK_PRUNE=1 also prunes the
# docker build cache afterwards.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }

dir=build/stack
env_file=$dir/env
compose="deploy/compose.sh --env-file $env_file -f deploy/docker-compose.dev.yml"

teardown() {
  if [ -f "$env_file" ]; then
    $compose --profile seed down -v --remove-orphans --timeout 5 >/dev/null 2>&1
    project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$env_file")
    docker rmi -f "$project-api:dev" >/dev/null 2>&1
    [ "${STACK_PRUNE:-0}" = 1 ] && docker builder prune -f >/dev/null 2>&1
    rm -f "$env_file"
  fi
}
trap 'teardown' EXIT
trap 'exit 130' INT TERM

mkdir -p "$dir" || exit 2
rm -f "$env_file"
deploy/gen-env.sh "$env_file" || exit 1

expected=$(node test/seed/seed.js --dry-run | sed -n 's/^SEEDED \([0-9]*\) .*/\1/p')
[ -n "$expected" ] || { echo "could not read the expected seed count"; exit 1; }
# The anonymous GET /patches list returns only published patches (private-patch policy); a private patch shows in the
# list only for its own author, who is not signed in here.
published_expected=$(node test/seed/seed.js --dry-run | sed -n 's/^PUBLISHED \([0-9]*\) .*/\1/p')
[ -n "$published_expected" ] || { echo "could not read the expected published count"; exit 1; }
port=$(sed -n 's/^API_HOST_PORT=//p' "$env_file")

echo "== up (project $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$env_file"), API on 127.0.0.1:$port)"
$compose up -d --build > "$dir/up.log" 2>&1 || { tail -n 30 "$dir/up.log"; echo "compose up failed"; exit 1; }

echo "== seed"
$compose run --rm seed > "$dir/seed.log" 2>&1 || { cat "$dir/seed.log"; echo "seed failed"; exit 1; }
grep "^SEEDED $expected " "$dir/seed.log" || { cat "$dir/seed.log"; echo "seed did not report $expected patches"; exit 1; }

echo "== seed again (idempotent)"
$compose run --rm seed > "$dir/seed2.log" 2>&1 || { cat "$dir/seed2.log"; echo "second seed failed"; exit 1; }
grep "^SEEDED $expected " "$dir/seed2.log" || { cat "$dir/seed2.log"; echo "second seed did not report $expected patches"; exit 1; }

echo "== GET /patches"
url="http://127.0.0.1:$port/patches"
i=0
while :; do
  if curl -fsS -m 5 -o "$dir/patches.json" "$url" 2>"$dir/curl.err"; then break; fi
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    cat "$dir/curl.err"; $compose logs api | tail -n 30
    echo "the API did not answer $url"; exit 1
  fi
  sleep 1
done
node -e '
const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const want = Number(process.argv[2]);
const bad = [];
if (j.success !== true) bad.push("success is not true");
if (j.count !== want) bad.push("count " + j.count + ", expected " + want);
if (!Array.isArray(j.result) || j.result.length !== want) bad.push("result length is not " + want);
if (bad.length) { console.error("GET /patches: " + bad.join("; ")); process.exit(1); }
console.log("GET /patches: " + j.count + " patches");
' "$dir/patches.json" "$published_expected" || exit 1

# The Pd seed (test/seed/pd-seed.js): every tracked .pd file is served back from the API's upload storage byte for
# byte, with its sha256 as a strong ETag, after the second (idempotent) seed.
echo "== Pd seed files"
node test/seed/check-pd-seed.js "http://127.0.0.1:$port" || { $compose logs api | tail -n 30; exit 1; }

echo "== published ports"
published=$(docker ps --filter "name=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$env_file")-" --format '{{.Names}} {{.Ports}}')
echo "$published"
if echo "$published" | grep -E '0\.0\.0\.0:|\[::\]:' >/dev/null; then
  echo "a port is published beyond 127.0.0.1"; exit 1
fi
echo "ok"
