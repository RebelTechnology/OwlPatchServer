#!/bin/sh
# Writes the env file of the production stack (deploy/docker-compose.yml): fresh secrets, the data directories,
# the images named in compiler/image.conf. Refuses to overwrite an existing file. The file is gitignored
# (deploy/.env); never commit it.
#
#   deploy/make-env.sh [path]        default path: deploy/.env
#
# Settings, from the environment when the script runs (defaults in brackets):
#   COMPOSE_PROJECT_NAME [opl]       names the containers and images
#   WEB_BIND [127.0.0.1]             the address web publishes on; 0.0.0.0 only behind a firewall you control
#   WEB_PORT [8080]
#   PUBLIC_BASE_URL [http://<WEB_BIND>:<WEB_PORT>]   the site's public origin, e.g. https://www.rebeltech.org
#   DATA_DIR [deploy/data]           Mongo's data, uploaded sources, builds, and pdlang/ for the in-browser
#                                    compiler the operator installs (docs/install.md) (created here)
#   OIDC_WORDPRESS_ISSUER, OIDC_WORDPRESS_CLIENT_ID, OIDC_WORDPRESS_CLIENT_SECRET,
#   OIDC_GOOGLE_CLIENT_ID, OIDC_GOOGLE_CLIENT_SECRET [empty: the provider is off]
#   COMPILE_TIMEOUT [180]
#   ON_DEMAND_BUILDS [0]             1 queues an OWL3 compile when a signed-in user asks for a missing OWL3 build
#   BACKGROUND_BUILDS [0]            1 turns on the background OWL3 queue (BACKGROUND_BUILD_WINDOW [02:00-06:00] UTC,
#                                    BACKGROUND_BUILD_PER_NIGHT [20]); see docs/api.md, "Build queue"
set -u
here=$(cd "$(dirname "$0")" && pwd)
out="${1:-$here/.env}"
if [ -e "$out" ]; then
  echo "make-env.sh: $out exists; remove it to regenerate" >&2
  exit 1
fi
command -v python3 >/dev/null 2>&1 || { echo "make-env.sh: python3 not found" >&2; exit 2; }
[ -f "$here/../compiler/image.conf" ] || { echo "make-env.sh: compiler/image.conf not found" >&2; exit 2; }

# The pinned OwlProgram image and the compiler image's name.
. "$here/../compiler/image.conf"

# What the compiler images build on. A local image pinned by id (sha256:...) cannot be named in FROM,
# so it gets the local tag compiler/build.sh uses, opl-toolchain:<first 12 hex digits of the id>; it is
# in no registry, so it must already be on this host (compiler/image.conf says how to rebuild it).
toolchain_from() {
  case "$1" in
    sha256:*)
      tag="opl-toolchain:$(echo "${1#sha256:}" | cut -c1-12)"
      docker image inspect "$1" >/dev/null 2>&1 || {
        echo "make-env.sh: the local image $1 (compiler/image.conf) is not on this host; rebuild it as image.conf says" >&2
        return 1
      }
      docker tag "$1" "$tag" || return 1
      echo "$tag" ;;
    *) echo "$1" ;;
  esac
}
from_owl2=$(toolchain_from "$OWLPROGRAM_IMAGE_OWL2") || exit 2
from_owl3=$(toolchain_from "$OWLPROGRAM_IMAGE_OWL3") || exit 2

name=$(printf '%s' "${COMPOSE_PROJECT_NAME:-opl}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')
bind=${WEB_BIND:-127.0.0.1}
port=${WEB_PORT:-8080}
data=${DATA_DIR:-$here/data}
case "$data" in /*) ;; *) data="$(pwd)/$data" ;; esac
timeout_s=${COMPILE_TIMEOUT:-180}

# The containers write the data directories as this user (never root).
uid=$(id -u)
gid=$(id -g)
if [ "$uid" = 0 ]; then
  uid=10001
  gid=10001
fi

mkdir -p "$data/mongo" "$data/patch-files" "$data/build" "$data/build-js" "$data/build-c" "$data/pdlang" || exit 2
if [ "$(id -u)" = 0 ]; then
  chown -R "$uid:$gid" "$data" || exit 2
fi

secret=$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))') || exit 2

mkdir -p "$(dirname "$out")" || exit 2
umask 077
{
  echo "COMPOSE_PROJECT_NAME=$name"
  echo "WEB_BIND=$bind"
  echo "WEB_PORT=$port"
  echo "PUBLIC_BASE_URL=${PUBLIC_BASE_URL:-http://$bind:$port}"
  echo "SESSION_SECRET=$secret"
  echo "DATA_DIR=$data"
  echo "OPL_UID=$uid"
  echo "OPL_GID=$gid"
  echo "OWLPROGRAM_IMAGE_OWL2=$OWLPROGRAM_IMAGE_OWL2"
  echo "OWLPROGRAM_FROM_OWL2=$from_owl2"
  echo "OWLPROGRAM_COMMIT_OWL2=$OWLPROGRAM_COMMIT_OWL2"
  echo "OWLPROGRAM_IMAGE_OWL3=$OWLPROGRAM_IMAGE_OWL3"
  echo "OWLPROGRAM_FROM_OWL3=$from_owl3"
  echo "OWLPROGRAM_COMMIT_OWL3=$OWLPROGRAM_COMMIT_OWL3"
  echo "COMPILER_IMAGE_OWL2=$COMPILER_IMAGE_OWL2"
  echo "COMPILER_IMAGE_OWL3=$COMPILER_IMAGE_OWL3"
  echo "COMPILE_TIMEOUT=$timeout_s"
  echo "ON_DEMAND_BUILDS=${ON_DEMAND_BUILDS:-0}"
  echo "BACKGROUND_BUILDS=${BACKGROUND_BUILDS:-0}"
  echo "BACKGROUND_BUILD_WINDOW=${BACKGROUND_BUILD_WINDOW:-02:00-06:00}"
  echo "BACKGROUND_BUILD_PER_NIGHT=${BACKGROUND_BUILD_PER_NIGHT:-20}"
  echo "OIDC_WORDPRESS_ISSUER=${OIDC_WORDPRESS_ISSUER:-}"
  echo "OIDC_WORDPRESS_CLIENT_ID=${OIDC_WORDPRESS_CLIENT_ID:-}"
  echo "OIDC_WORDPRESS_CLIENT_SECRET=${OIDC_WORDPRESS_CLIENT_SECRET:-}"
  echo "OIDC_GOOGLE_CLIENT_ID=${OIDC_GOOGLE_CLIENT_ID:-}"
  echo "OIDC_GOOGLE_CLIENT_SECRET=${OIDC_GOOGLE_CLIENT_SECRET:-}"
} > "$out"
echo "wrote $out"
