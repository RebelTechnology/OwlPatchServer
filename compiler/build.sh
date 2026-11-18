#!/bin/sh
# Builds the compiler image (compiler/image.conf: COMPILER_IMAGE) on the pinned OwlProgram image,
# pulling that first if it is not here yet. Prints the image name on the last line.
# A rebuild that changes the image removes the one it replaces, so no dangling images pile up.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
. "$here/image.conf"

if ! docker image inspect "$OWLPROGRAM_IMAGE" >/dev/null 2>&1; then
  echo "pulling $OWLPROGRAM_IMAGE" >&2
  docker pull "$OWLPROGRAM_IMAGE" >&2
fi

old=$(docker image inspect --format '{{.Id}}' "$COMPILER_IMAGE" 2>/dev/null || true)
docker build -q \
  --build-arg "OWLPROGRAM_IMAGE=$OWLPROGRAM_IMAGE" \
  --label "org.rebeltech.owlprogram.image=$OWLPROGRAM_IMAGE" \
  --label "org.rebeltech.owlprogram.commit=$OWLPROGRAM_COMMIT" \
  -t "$COMPILER_IMAGE" "$here" >&2
new=$(docker image inspect --format '{{.Id}}' "$COMPILER_IMAGE")
if [ -n "$old" ] && [ "$old" != "$new" ]; then
  docker rmi "$old" >/dev/null 2>&1 || true
fi
echo "$COMPILER_IMAGE"
