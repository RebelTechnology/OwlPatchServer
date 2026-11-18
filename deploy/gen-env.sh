#!/bin/sh
# Writes the env file for docker-compose.dev.yml: the compose project name (from
# $LOOP_SESSION, else "opl-dev"), free loopback ports, and freshly generated secrets.
#
#   deploy/gen-env.sh [path]       default path: deploy/.env (gitignored)
#
# Refuses to overwrite an existing file; delete it first. No secrets are committed.
set -u
here=$(cd "$(dirname "$0")" && pwd)
out="${1:-$here/.env}"
if [ -e "$out" ]; then
  echo "gen-env.sh: $out exists; remove it to regenerate" >&2
  exit 1
fi
command -v python3 >/dev/null 2>&1 || { echo "gen-env.sh: python3 not found" >&2; exit 2; }

# Compose project names: lowercase letters, digits, dashes, underscores.
name=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')

# Two distinct free ports on 127.0.0.1 (held open together so they differ).
ports=$(python3 -c '
import socket
a = socket.socket(); a.bind(("127.0.0.1", 0))
b = socket.socket(); b.bind(("127.0.0.1", 0))
print(a.getsockname()[1], b.getsockname()[1])
') || exit 2
api_port=${ports% *}
mongo_port=${ports#* }

secret() { python3 -c 'import secrets; print(secrets.token_hex(24))'; }

mkdir -p "$(dirname "$out")" || exit 2
umask 077
{
  echo "COMPOSE_PROJECT_NAME=$name"
  echo "API_HOST_PORT=$api_port"
  echo "MONGO_HOST_PORT=$mongo_port"
  echo "JWT_SECRET=$(secret)"
  echo "API_KEY=$(secret)"
  echo "PATCH_UPLOAD_SECRET=$(secret)"
} > "$out"
echo "wrote $out"
