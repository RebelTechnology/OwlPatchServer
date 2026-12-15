#!/bin/sh
# deploy/upgrade-env.sh, offline (docker stubbed): an env file written by the 19 November make-env.sh gets the
# settings the compose file now requires, keeps every value it had (the secrets, the OIDC settings, the ports, the
# data directory), loses the two settings that no longer exist, and a second run changes nothing. Also that the
# compose file can then be rendered with it, when a compose is at hand.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
work=build/upgrade-env
rm -rf "$work"; mkdir -p "$work/bin" || exit 2
fail() { echo "54-upgrade-env: $*" >&2; exit 1; }

cat > "$work/bin/docker" <<'EOF'
#!/bin/sh
# make-env.sh only asks whether a local image exists and tags it.
case "$1 $2" in
  "image inspect"|"tag "*) exit 0 ;;
esac
case "$1" in tag) exit 0 ;; esac
echo "docker stub: $*" >&2; exit 1
EOF
chmod +x "$work/bin/docker"
PATH="$root/$work/bin:$PATH"; export PATH

env_file=$work/env
cat > "$env_file" <<EOF
COMPOSE_PROJECT_NAME=oldsite
WEB_BIND=127.0.0.1
WEB_PORT=18080
PUBLIC_BASE_URL=https://old.example.org
SESSION_SECRET=old-session-secret-keep-me
DATA_DIR=$root/$work/data
OPL_UID=1234
OPL_GID=100
OWLPROGRAM_IMAGE=ghcr.io/rebeltechnology/owlprogram@sha256:1feb17cd1283b4219f9b525025edb5824d4512971199e7fb00f8f1bdc285cd2d
COMPILER_IMAGE=opl-compiler:0.1.0
COMPILE_TIMEOUT=240
OIDC_WORDPRESS_ISSUER=https://wp.example.org
OIDC_WORDPRESS_CLIENT_ID=client
OIDC_WORDPRESS_CLIENT_SECRET=old-oidc-secret-keep-me
OIDC_GOOGLE_CLIENT_ID=
OIDC_GOOGLE_CLIENT_SECRET=
EXTRA_SETTING=added-by-hand
EOF
chmod 600 "$env_file"

out=$(deploy/upgrade-env.sh "$env_file") || { echo "$out"; fail "upgrade-env.sh failed"; }
echo "$out"
want() { grep -q "^$1\$" "$env_file" || fail "$env_file lacks the line $1"; }
unwanted() { grep -q "^$1=" "$env_file" && fail "$env_file still has $1"; }
for kept in COMPOSE_PROJECT_NAME=oldsite WEB_PORT=18080 PUBLIC_BASE_URL=https://old.example.org \
  SESSION_SECRET=old-session-secret-keep-me OPL_UID=1234 COMPILE_TIMEOUT=240 OIDC_WORDPRESS_ISSUER=https://wp.example.org \
  OIDC_WORDPRESS_CLIENT_SECRET=old-oidc-secret-keep-me EXTRA_SETTING=added-by-hand; do
  want "$kept"
done
. compiler/image.conf
want "OWLPROGRAM_IMAGE_OWL2=$OWLPROGRAM_IMAGE_OWL2"
want "OWLPROGRAM_IMAGE_OWL3=$OWLPROGRAM_IMAGE_OWL3"
want "COMPILER_IMAGE_OWL2=$COMPILER_IMAGE_OWL2"
want "COMPILER_IMAGE_OWL3=$COMPILER_IMAGE_OWL3"
want "ON_DEMAND_BUILDS=0"
want "BACKGROUND_BUILDS=0"
grep -q '^OWLPROGRAM_FROM_OWL2=' "$env_file" || fail "no OWLPROGRAM_FROM_OWL2"
unwanted OWLPROGRAM_IMAGE
unwanted COMPILER_IMAGE
[ "$(sed -n 's/^SESSION_SECRET=//p' "$env_file" | wc -l)" = 1 ] || fail "SESSION_SECRET twice"
[ -f "$env_file.before-upgrade" ] || fail "the old file was not kept"
grep -q '^COMPILER_IMAGE=opl-compiler:0.1.0$' "$env_file.before-upgrade" || fail "the kept file is not the old one"
[ -d "$work/data/pdlang" ] || fail "the pdlang data directory was not created"
[ "$(ls -l "$env_file" | cut -c1-10)" = "-rw-------" ] || fail "the env file is not mode 600"

echo "== a second run changes nothing"
cp "$env_file" "$work/after-first"
out=$(deploy/upgrade-env.sh "$env_file") || fail "the second run failed"
echo "$out"
cmp -s "$env_file" "$work/after-first" || fail "the second run changed the file"

echo "== a missing file is refused"
if deploy/upgrade-env.sh "$work/none" >/dev/null 2>&1; then fail "a missing env file was accepted"; fi

echo "== the compose file renders with it"
if docker compose version >/dev/null 2>&1 || command -v docker-compose >/dev/null 2>&1 || [ -x "${OPL_ROOT:-/nonexistent}/.tools/bin/docker-compose" ]; then
  PATH=$(printf '%s' "$PATH" | sed "s|$root/$work/bin:||")
  if deploy/compose.sh --env-file "$env_file" -f deploy/docker-compose.yml config -q 2> "$work/config.err"; then
    echo "ok: docker compose config"
  else
    cat "$work/config.err"; fail "the compose file does not render with the upgraded env file"
  fi
else
  echo "skipped: no docker compose here"
fi
rm -rf "$work"
echo "54-upgrade-env: ok"
