#!/bin/sh
# One command from nothing to a running stack: writes deploy/.env if there is none (deploy/make-env.sh, which
# reads the settings it documents from the environment), builds the images, starts everything and waits until
# every service is healthy.
#
#   deploy/up.sh            bring the stack up
#   deploy/up.sh down       stop it (the data stays in $DATA_DIR)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
env_file="$here/.env"

if [ "${1:-}" = down ]; then
  exec "$here/compose.sh" --env-file "$env_file" -f "$here/docker-compose.yml" down --remove-orphans
fi

[ -e "$env_file" ] || "$here/make-env.sh" "$env_file"
"$here/compose.sh" --env-file "$env_file" -f "$here/docker-compose.yml" up -d --build --wait
bind=$(sed -n 's/^WEB_BIND=//p' "$env_file")
port=$(sed -n 's/^WEB_PORT=//p' "$env_file")
echo "up: http://$bind:$port/"
