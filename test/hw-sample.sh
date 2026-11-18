#!/bin/sh
# PH3 hardware-sample operator validation page (GOALS.md DEL4, PLAN.md PH3; prompts/common.md
# "Operator validation"). Serves, over an HTTPS tunnel the operator opens with Midway, the real
# SPA backed by the real compiler, Mongo and the API, with six patches (one per compilation type,
# test/preview/patches.js) seeded and compiled at startup, so each patch page has a .syx and the
# SPA's device Load/Run control. HTTPS is required for Web MIDI, which the device Load/Run uses.
# The operator connects an OWL2 over USB, opens the link, and loads/runs each listed patch from its
# Device tab; see test/hw-sample.md.
#
#   test/hw-sample.sh            (from the repo root or anywhere)
#
# It prints `LINK: <url>` and, per patch, the patch page URL, stays in the foreground, and on
# SIGTERM cleans up the tunnel, the containers and the stack. Everything binds 127.0.0.1; only the
# web port is tunnelled (never the API, Mongo, the compiler or the OIDC provider directly). No
# --allow: the link is for the operator alone, who signs in with Midway. The seeded patches are
# published, so the operator views every page and uses Load/Run and the preview without logging in
# to the app; no app credentials are used.
#
# Testing: set PREVIEW_TUNNEL_CMD to a stub command to run without a real tunnel, e.g.
#   PREVIEW_TUNNEL_CMD="test/tunnel-stub.sh" test/hw-sample.sh
# The stub is called as `<cmd> create <port> --name <name>`, must print `LINK: <url>` (or a line
# with an https URL) and stay in the foreground until killed.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)

command -v docker >/dev/null 2>&1 || { echo "hw-sample: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "hw-sample: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "hw-sample: python3 not found" >&2; exit 1; }

TUNNEL_CMD="${PREVIEW_TUNNEL_CMD:-tunnel}"
TUNNEL_NAME="${HW_SAMPLE_TUNNEL_NAME:-opl-hw-sample}"
command -v "$TUNNEL_CMD" >/dev/null 2>&1 || [ -x "$TUNNEL_CMD" ] || { echo "hw-sample: tunnel command '$TUNNEL_CMD' not found" >&2; exit 1; }

PREVIEW_NAME=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-hw
PREVIEW_OUT="$ROOT/build/hw-sample"
export PREVIEW_NAME PREVIEW_OUT
# shellcheck source=test/preview-stack.sh
. "$ROOT/test/preview-stack.sh"

TUNNEL_PID=""
cleanup() {
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" >/dev/null 2>&1
  preview_stack_cleanup
}
trap cleanup EXIT
trap 'exit 0' INT TERM

# --- prepare the stack and the front door (so the tunnel has a port to expose) -----------
preview_stack_prepare || { echo "hw-sample: could not prepare the stack" >&2; exit 1; }

# --- the HTTPS tunnel over the web port --------------------------------------------------
echo "== tunnel: $TUNNEL_CMD create $WEB_PORT --name $TUNNEL_NAME"
: > "$PREVIEW_OUT/tunnel.log"
"$TUNNEL_CMD" create "$WEB_PORT" --name "$TUNNEL_NAME" > "$PREVIEW_OUT/tunnel.log" 2>&1 &
TUNNEL_PID=$!

# Wait for the tunnel URL: a `LINK: <url>` line or any https URL in the output.
LINK=""
i=0
while [ "$i" -lt 150 ]; do
  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    echo "hw-sample: the tunnel command exited:" >&2
    cat "$PREVIEW_OUT/tunnel.log" >&2
    exit 1
  fi
  LINK=$(sed -n 's/.*LINK: *\(https:\/\/[^ ]*\).*/\1/p' "$PREVIEW_OUT/tunnel.log" | head -n 1)
  [ -z "$LINK" ] && LINK=$(grep -o 'https://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]*' "$PREVIEW_OUT/tunnel.log" | head -n 1)
  [ -n "$LINK" ] && break
  i=$((i + 1))
  sleep 0.2
done
if [ -z "$LINK" ]; then
  echo "hw-sample: could not read the tunnel URL from:" >&2
  cat "$PREVIEW_OUT/tunnel.log" >&2
  exit 1
fi
LINK="${LINK%/}"

# --- bring up the backends and compile the patches ---------------------------------------
preview_stack_backends || { echo "hw-sample: could not start the backends" >&2; exit 1; }

PATCHES="$PREVIEW_OUT/patches.json"
[ -s "$PATCHES" ] || { echo "hw-sample: no patch manifest at $PATCHES" >&2; exit 1; }

# --- announce the link and the per-patch pages -------------------------------------------
echo ""
echo "LINK: $LINK"
echo ""
echo "Patches (open each, go to the Device tab, Connect, then Load):"
node -e '
  const fs = require("fs");
  const link = process.argv[1];
  const patches = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  for (const p of patches) {
    console.log("  " + p.key.padEnd(11) + p.name.padEnd(18) + link + "/patch/" + p.seoName + "#Device");
  }
' "$LINK" "$PATCHES"
echo ""
echo "Patch list: $LINK/patches/latest"
echo ""
echo "Serving. Press Ctrl-C (or send SIGTERM) to stop; the tunnel, containers and stack are removed on exit."

# --- stay in the foreground until signalled ----------------------------------------------
# Wait on the tunnel; if it dies, stop.
while kill -0 "$TUNNEL_PID" 2>/dev/null; do
  sleep 2
done
echo "hw-sample: the tunnel ended; stopping." >&2
