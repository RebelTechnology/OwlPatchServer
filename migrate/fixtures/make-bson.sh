#!/bin/sh
# Writes migrate/fixtures/patches.bson: the synthetic dump (synthetic/dump/patches.json) loaded with mongoimport
# and written back with mongodump, both from the mongo:4.4 image the stack runs, so the BSON reader is tested on
# what mongodump really writes. Run after make-synthetic.js; commit the result. Needs docker.
set -u
here=$(cd "$(dirname "$0")" && pwd)
name=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-make-bson
work=$here/../../build/make-bson
rm -rf "$work" && mkdir -p "$work" || exit 2
cleanup() { docker rm -f "$name" >/dev/null 2>&1; rm -rf "$work"; }
trap cleanup EXIT
trap 'exit 130' INT TERM

docker run -d --name "$name" --network none --user "$(id -u):$(id -g)" \
  -v "$here/synthetic/dump:/in:ro" -v "$work:/out" --tmpfs /data/db:rw,mode=1777 --tmpfs /data/configdb:rw,mode=1777 \
  mongo:4.4 mongod --bind_ip 127.0.0.1 --nojournal >/dev/null || exit 1
i=0
until docker exec "$name" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -lt 60 ] || { echo "mongod did not start"; docker logs "$name" | tail -n 20; exit 1; }
  sleep 1
done
docker exec "$name" mongoimport --quiet --db owl --collection patches --file /in/patches.json || exit 1
docker exec "$name" mongodump --quiet --db owl --collection patches --out /out || exit 1
cp "$work/owl/patches.bson" "$here/patches.bson" || exit 1
echo "wrote $here/patches.bson ($(wc -c < "$here/patches.bson") bytes)"
