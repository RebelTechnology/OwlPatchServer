#!/bin/sh
# Builds the compiler image for one platform (compiler/image.conf: COMPILER_IMAGE_<platform>) on that
# platform's pinned OwlProgram image, pulling it first if it is not here yet (a local
# image, pinned by id, cannot be pulled: it must exist). Prints the image name on the
# last line.
# Usage: compiler/build.sh [OWL2|OWL3]   (default OWL2)
# A rebuild that changes the image removes the one it replaces, so no dangling images pile up.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
. "$here/image.conf"

platform=${1:-OWL2}
case "$platform" in
  OWL2) base=$OWLPROGRAM_IMAGE_OWL2; commit=$OWLPROGRAM_COMMIT_OWL2; image=$COMPILER_IMAGE_OWL2 ;;
  OWL3) base=$OWLPROGRAM_IMAGE_OWL3; commit=$OWLPROGRAM_COMMIT_OWL3; image=$COMPILER_IMAGE_OWL3 ;;
  *) echo "build.sh: unknown platform $platform (OWL2 or OWL3)" >&2; exit 2 ;;
esac

if ! docker image inspect "$base" >/dev/null 2>&1; then
  case "$base" in
    sha256:*)
      echo "build.sh: the local image $base (compiler/image.conf) is not on this host; it is in no registry." >&2
      echo "Rebuild it as image.conf says, then pin its new id there." >&2
      exit 1 ;;
  esac
  echo "pulling $base" >&2
  docker pull "$base" >&2
fi

# BuildKit cannot build FROM an image id: build on a local tag that points at it.
from=$base
case "$base" in
  sha256:*) from="opl-toolchain:$(echo "${base#sha256:}" | cut -c1-12)"; docker tag "$base" "$from" ;;
esac

# OwlProgram's images are linux/amd64 only: say so, or BuildKit on an arm64 machine looks for an arm64 one.
old=$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null || true)
docker build -q --platform linux/amd64 \
  --build-arg "OWLPROGRAM_IMAGE=$base" \
  --build-arg "OWLPROGRAM_FROM=$from" \
  --build-arg "OWLPROGRAM_COMMIT=$commit" \
  --build-arg "OWL_PLATFORM=$platform" \
  --label "org.rebeltech.owlprogram.image=$base" \
  --label "org.rebeltech.owlprogram.commit=$commit" \
  --label "org.rebeltech.owl.platform=$platform" \
  -f "$here/Dockerfile" -t "$image" "$here/.." >&2
new=$(docker image inspect --format '{{.Id}}' "$image")
if [ -n "$old" ] && [ "$old" != "$new" ]; then
  docker rmi "$old" >/dev/null 2>&1 || true
fi
echo "$image"
