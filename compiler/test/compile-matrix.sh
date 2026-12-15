#!/bin/sh
# The compile matrix: matrix A (a known-good patch
# for every compilation type, outputs validated) and matrix C (failures, hostile names, the
# concurrency limit, a time-out) through the compiler's HTTP service on the pinned OwlProgram
# image; matrix B (real library patches, fixtures/B/, ci/full.d/74-compile-matrix-b.sh) when asked
# for. matrix.js says what each case checks.
#
# One container, named after $OPL_SESSION, no network, no published port, removed on exit, also on
# failure. About 3 minutes for A and C (the time-out case waits the service's 80 s floor, alongside
# the rest), about 2 minutes for B. Outputs go to build/compile-matrix/ (B: build/compile-matrix-B/).
# Usage: compiler/test/compile-matrix.sh [A|B|C|AC|...] [CASE-ID ...]   (default: A and C, every case)
# OPL_PLATFORM=OWL3 runs it on the OWL3 compiler (outputs in build/compile-matrix[-B]-OWL3/).
# Needs docker and node 20+. Run from anywhere.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }

part=AC
if [ $# -gt 0 ]; then part=$1; shift; fi
case "$part" in
  *[!ABC]*|'') echo "unknown matrix part: $part (A, B, C or a combination)"; exit 2 ;;
esac
platform=${OPL_PLATFORM:-OWL2}
out=build/compile-matrix
[ "$part" = B ] && out=build/compile-matrix-B
[ "$platform" = OWL2 ] || out="$out-$platform"
name="${OPL_SESSION:-local}-compiler-matrix"
mkdir -p "$out" || exit 2
rm -rf "$out/req" "$out/out"
mkdir -p "$out/req" "$out/out"

teardown() {
  docker rm -f "$name" >/dev/null 2>&1
}
trap 'teardown' EXIT
trap 'exit 130' INT TERM

echo "== image"
image=$(compiler/build.sh "$platform" 2> "$out/build.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$out/build.log"; echo "compiler image build failed"; exit 1; }
echo "$image on $(sed -n "s/^OWLPROGRAM_IMAGE_$platform=//p" compiler/image.conf)"

echo "== start $name"
docker rm -f "$name" >/dev/null 2>&1
docker run -d --init --name "$name" --network none \
  --cap-drop ALL --security-opt no-new-privileges --memory 3g --pids-limit 512 \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
  -v "$PWD/compiler/test:/check:ro" -v "$PWD/$out/req:/req:ro" \
  "$image" > /dev/null || { echo "could not start the compiler container"; exit 1; }
if ! docker exec "$name" node /check/post.js health > "$out/health.out" 2>&1; then
  cat "$out/health.out"; docker logs "$name" 2>&1 | tail -n 20; echo "the compiler did not start"; exit 1
fi
cat "$out/health.out"
[ "$(docker exec "$name" id -u)" != 0 ] || { echo "the compiler runs as root"; exit 1; }
# Anything the compiler (user owl) writes outside /jobs and emscripten's cache is found by this marker.
docker exec "$name" touch /tmp/matrix-marker || { echo "could not write the marker"; exit 1; }
sleep 1

status=0
node compiler/test/matrix.js "$name" "$out" "$part" "$@" || status=1

echo "== nothing outside the job directories"
# .cache/rosetta is Docker Desktop's x86 emulation on an arm64 Mac (HOME is /jobs), not a job.
left=$(docker exec "$name" sh -c 'find /jobs -mindepth 1 -maxdepth 1 ! -name .cache; find /jobs/.cache -mindepth 1 -maxdepth 1 ! -name rosetta 2>/dev/null' | wc -l | tr -d ' ')
[ "$left" = 0 ] || { echo "$left job directories left in /jobs"; status=1; }
stray=$(docker exec "$name" sh -c 'find / -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /jobs -o -path /opt/emsdk/upstream/emscripten/cache \) -prune -o -type f -newer /tmp/matrix-marker -not -name matrix-marker -print 2>/dev/null | head -n 20')
if [ -n "$stray" ]; then echo "files written outside /jobs:"; echo "$stray"; status=1; fi
docker logs "$name" > "$out/service.log" 2>&1
[ "$status" = 0 ] && echo ok
exit $status
