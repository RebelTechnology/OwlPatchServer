#!/bin/sh
# Runs Docker Compose v2 with the given arguments: `docker compose` when the plugin is
# installed, else a `docker-compose` binary on PATH or in $LOOP_ROOT/.tools/bin, else
# downloads the pinned standalone binary (checksum verified) to that directory, or to
# build/bin in this repo when there is no $LOOP_ROOT.
set -u
VERSION=v2.29.7
SHA256=383ce6698cd5d5bbf958d2c8489ed75094e34a77d340404d9f32c4ae9e12baf0
repo=$(cd "$(dirname "$0")/.." && pwd)

if docker compose version >/dev/null 2>&1; then
  exec docker compose "$@"
fi
if command -v docker-compose >/dev/null 2>&1; then
  exec docker-compose "$@"
fi

if [ -n "${LOOP_ROOT:-}" ]; then
  bindir="$LOOP_ROOT/.tools/bin"
else
  bindir="$repo/build/bin"
fi
bin="$bindir/docker-compose"
if [ ! -x "$bin" ]; then
  mkdir -p "$bindir" || exit 2
  tmp="$bin.$$.part"
  echo "compose.sh: downloading docker-compose $VERSION to $bin" >&2
  curl -fsSL -o "$tmp" \
    "https://github.com/docker/compose/releases/download/$VERSION/docker-compose-linux-x86_64" \
    || { rm -f "$tmp"; echo "compose.sh: download failed" >&2; exit 2; }
  if [ "$(sha256sum "$tmp" | cut -d' ' -f1)" != "$SHA256" ]; then
    rm -f "$tmp"
    echo "compose.sh: checksum mismatch for the downloaded docker-compose" >&2
    exit 2
  fi
  chmod +x "$tmp" && mv "$tmp" "$bin" || exit 2
fi
exec "$bin" "$@"
