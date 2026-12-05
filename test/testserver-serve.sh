#!/bin/sh
# The foreground process of bin/testserver: the preview stack (test/preview-stack.sh: real compiler,
# Mongo, API, mock OIDC, front door) on 127.0.0.1:$PREVIEW_WEB_PORT, run from an exported commit.
# bin/testserver starts it detached, from the export, and stops it with SIGTERM (which removes the
# containers and processes). Not meant to be run by hand; see docs/testserver.md.
#
# Environment: PREVIEW_LIVE_SUBSET (the live-data subset, or "none"; docs/testserver.md), PREVIEW_WEB_PORT (required), TESTSERVER_STATE (required, the state dir),
# TESTSERVER_COMMIT (the commit exported here), PREVIEW_NAME (container prefix, default testserver).
# When the stack is up it writes $TESTSERVER_STATE/ready with the commit; it removes it on exit.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)
: "${PREVIEW_WEB_PORT:?}" "${TESTSERVER_STATE:?}"
PREVIEW_NAME=${PREVIEW_NAME:-testserver}
PREVIEW_OUT="$ROOT/build/testserver"
export PREVIEW_NAME PREVIEW_OUT PREVIEW_WEB_PORT
# shellcheck source=test/preview-stack.sh
. "$ROOT/test/preview-stack.sh"

cleanup() {
  rm -f "$TESTSERVER_STATE/ready"
  preview_stack_cleanup
}
trap cleanup EXIT
trap 'exit 0' INT TERM

rm -f "$TESTSERVER_STATE/ready"
preview_stack_prepare || { echo "testserver-serve: could not prepare the stack" >&2; exit 1; }
preview_stack_backends || { echo "testserver-serve: could not start the backends" >&2; exit 1; }
preview_stack_real_patches || { echo "testserver-serve: could not load the real patches" >&2; exit 1; }
printf '%s\n' "${TESTSERVER_COMMIT:-unknown}" > "$TESTSERVER_STATE/ready"
echo "testserver-serve: serving ${TESTSERVER_COMMIT:-unknown} on $SITE"
while :; do sleep 2; done
