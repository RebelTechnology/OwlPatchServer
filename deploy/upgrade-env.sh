#!/bin/sh
# Brings the env file of a running stack up to what this checkout's compose file asks for, keeping every value
# already in it (the session secret, the OIDC settings, the data directory, the ports).
#
#   deploy/upgrade-env.sh [env file]      [deploy/.env]
#
# It runs deploy/make-env.sh into a temporary file with the stack's own project name, ports, public URL, data
# directory and user, and adds every setting the old file lacks. It also removes the settings that no longer
# exist (OWLPROGRAM_IMAGE and COMPILER_IMAGE, replaced by one per platform). The old file is kept as
# <env file>.before-upgrade. Running it again changes nothing. The data directories the new stack mounts are
# created, as make-env.sh does (`pdlang/`).
#
# make-env.sh needs the two local toolchain images on this host (compiler/image.conf); the script stops there
# when they are missing, and leaves the env file as it was.
set -u
here=$(cd "$(dirname "$0")" && pwd)
env_file=${1:-$here/.env}
[ -f "$env_file" ] || { echo "upgrade-env.sh: $env_file not found" >&2; exit 2; }

value() { sed -n "s/^$1=//p" "$env_file" | head -n 1; }

new=$(mktemp "${TMPDIR:-/tmp}/upgrade-env.XXXXXX") || exit 2
tmp_out="$new.merged"
trap 'rm -f "$new" "$tmp_out"' EXIT
rm -f "$new"  # make-env.sh does not overwrite

COMPOSE_PROJECT_NAME=$(value COMPOSE_PROJECT_NAME) WEB_BIND=$(value WEB_BIND) WEB_PORT=$(value WEB_PORT) \
  PUBLIC_BASE_URL=$(value PUBLIC_BASE_URL) DATA_DIR=$(value DATA_DIR) COMPILE_TIMEOUT=$(value COMPILE_TIMEOUT) \
  "$here/make-env.sh" "$new" > /dev/null || { echo "upgrade-env.sh: make-env.sh failed; $env_file is unchanged" >&2; exit 1; }

added=""
umask 077
# The old file's lines, less the settings that are gone; then the new file's lines for keys the old one lacks.
grep -v -E '^(OWLPROGRAM_IMAGE|COMPILER_IMAGE)=' "$env_file" > "$tmp_out"
while IFS= read -r line; do
  key=${line%%=*}
  grep -q "^$key=" "$env_file" && continue
  # The new file's SESSION_SECRET etc. are never needed: the old file always has them.
  printf '%s\n' "$line" >> "$tmp_out"
  added="$added $key"
done < "$new"

if cmp -s "$tmp_out" "$env_file"; then
  echo "upgrade-env.sh: $env_file is up to date"
  exit 0
fi
cp -p "$env_file" "$env_file.before-upgrade" || exit 2
cat "$tmp_out" > "$env_file"
echo "upgrade-env.sh: $env_file updated (the old one is $env_file.before-upgrade); added:$added"
