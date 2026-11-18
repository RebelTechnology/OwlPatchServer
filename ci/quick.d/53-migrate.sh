#!/bin/sh
# DEL6 migration, offline: the migration's unit tests (node:test: the BSON and JSON dump readers, the URL rewrite,
# the star dedupe, users, builds, apply and its idempotence on an in-memory target, the old API's list semantics),
# then a dry run of migrate/migrate.js on the synthetic dump, from the mongoexport JSON and from the mongodump
# BSON, against an empty database. No containers, no network; a few seconds. ci/full.d/91-parity.sh runs the
# migration for real on a fresh stack.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "53-migrate: node not found"; exit 1; }
out=build/migrate
mkdir -p "$out" || exit 2

echo "== unit tests"
if ! node --test migrate/test/*.test.js > "$out/unit.log" 2>&1; then
  grep -v '^ *at ' "$out/unit.log" | tail -n 60
  echo "53-migrate: unit tests failed (log $out/unit.log)"; exit 1
fi
grep -E '^(ℹ |# )(tests|pass|fail|skipped)' "$out/unit.log"
grep -E '^﹣|# SKIP' "$out/unit.log"

src=migrate/fixtures/synthetic
expect="^SUMMARY mode=dry-run changes=28 patch=10 user=3 file=8 build=7 warnings=3 kept=0 "
for dump in "$src/dump/patches.json" migrate/fixtures/patches.bson; do
  echo "== dry run, $dump"
  if ! MONGO_CONNECTION_STRING= node migrate/migrate.js --source "$src" --dump "$dump" --no-mongo > "$out/dry-run.log" 2>&1; then
    cat "$out/dry-run.log"; echo "53-migrate: the dry run failed"; exit 1
  fi
  grep -E '^(warning|note|SUMMARY)' "$out/dry-run.log"
  grep -q "$expect" "$out/dry-run.log" || { echo "53-migrate: expected a line matching: $expect"; exit 1; }
  if grep -q '^did ' "$out/dry-run.log"; then echo "53-migrate: the dry run wrote something"; exit 1; fi
done
echo "53-migrate: ok"
