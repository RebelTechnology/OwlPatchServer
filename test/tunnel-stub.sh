#!/bin/sh
# A stand-in for `tunnel` so test/hw-sample.sh can be exercised without a real HTTPS tunnel
# (prompts/common.md asks the serving script to be tested with a stubbed tunnel when one is not
# usable). Called as `tunnel-stub.sh create <port> --name <name>`: it prints a LINK line pointing
# at the local web port (so a curl of the printed URL would still reach the front door, HTTP not
# HTTPS) and stays in the foreground until it is killed, like the real `tunnel create`.
set -u
cmd="${1:-}"
port="${2:-}"
if [ "$cmd" != "create" ] || [ -z "$port" ]; then
  echo "tunnel-stub: usage: tunnel-stub.sh create <port> --name <name>" >&2
  exit 2
fi
# The real tunnel gives an HTTPS URL on a public host; the stub points at the local port so a
# caller that curls the URL still reaches the front door. hw-sample only parses the URL.
echo "LINK: https://127.0.0.1:$port (stub tunnel; local only, not a real HTTPS endpoint)"
echo "tunnel-stub: pretending to serve port $port; Ctrl-C to stop"
# Stay in the foreground until signalled, as the real `tunnel create` does.
trap 'exit 0' INT TERM
while true; do sleep 2; done
