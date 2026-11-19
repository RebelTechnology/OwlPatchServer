#!/bin/sh
# Brings up (or removes) the throwaway WordPress OIDC provider of ci/full.d/61-wordpress-oidc.sh.
#
#   test/wordpress/setup.sh up <outdir> <wp-port> <site-url>
#   test/wordpress/setup.sh down <outdir>
#   test/wordpress/setup.sh logs <outdir>      (the WordPress container log)
#
# `up` stages the plugin (Automattic's OpenID Connect Server, one pinned version, downloaded once into
# $LOOP_ROOT/.cache/owl-wp and checked against its sha256), the cutover claims plugin copied from the OwlServer
# worktree ($OWLSERVER_DIR, default ../OwlServer next to this repo) and a fresh RSA key pair into <outdir>/stage;
# starts the compose project (test/wordpress/docker-compose.yml: mariadb, wordpress on 127.0.0.1:<wp-port>);
# installs WordPress with wp-cli, activates both plugins and creates the two test users. The mu-plugin
# test/wordpress/opl-production-like.php and an application password for the administrator make this HTTP site
# answer `Authorization: Basic` on REST requests as the live HTTPS site does (core's 401, so client_secret_basic fails). <site-url> is the
# patch-library site the claims plugin registers as client (its /api/login/callback is the redirect URI).
# It writes <outdir>/wp.env (passwords and ids for the test; gitignored build output) and prints "wp ready".
# Exit 3 when OwlServer or the plugin download is not available (the caller reports a SKIP).
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)

PLUGIN_VERSION=2.0.3
PLUGIN_SHA256=99456ec3e15ea8084423924200fb411b74f8f3bb6f8de11cb5c9e28eb544d47c
PLUGIN_URL="https://downloads.wordpress.org/plugin/openid-connect-server.$PLUGIN_VERSION.zip"

mode=${1:-}
out=${2:-}
[ -n "$out" ] || { echo "usage: setup.sh up <outdir> <wp-port> <site-url> | down <outdir>" >&2; exit 2; }
case "$out" in /*) ;; *) out=$root/$out ;; esac
name=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-wp
compose="deploy/compose.sh -p $name --env-file $out/compose.env -f test/wordpress/docker-compose.yml"

case "$mode" in
  down)
    [ -f "$out/compose.env" ] && $compose --profile tools down -v --remove-orphans --timeout 5 >/dev/null 2>&1
    rm -rf "$out/stage" "$out/compose.env"
    exit 0
    ;;
  logs)
    $compose logs --no-color --no-log-prefix wordpress 2>&1
    exit 0
    ;;
  up) ;;
  *) echo "usage: setup.sh up <outdir> <wp-port> <site-url> | down <outdir>" >&2; exit 2 ;;
esac

wp_port=${3:-}
site_url=${4:-}
[ -n "$wp_port" ] && [ -n "$site_url" ] || { echo "setup.sh up needs <wp-port> and <site-url>" >&2; exit 2; }

owlserver=${OWLSERVER_DIR:-$root/../OwlServer}
claims_src=$owlserver/web/wordpress/wp-content/plugins/owl-oidc-claims.php
[ -f "$claims_src" ] || { echo "setup: $claims_src not found (set OWLSERVER_DIR)" >&2; exit 3; }
command -v openssl >/dev/null 2>&1 || { echo "setup: openssl not found" >&2; exit 1; }

cache=${LOOP_ROOT:+$LOOP_ROOT/.cache/owl-wp}
cache=${cache:-$root/build/cache/owl-wp}
mkdir -p "$cache" || exit 2
zip=$cache/openid-connect-server.$PLUGIN_VERSION.zip
if [ ! -f "$zip" ]; then
  curl -fsSL -m 120 -o "$zip.part" "$PLUGIN_URL" || { rm -f "$zip.part"; echo "setup: could not download $PLUGIN_URL" >&2; exit 3; }
  mv "$zip.part" "$zip"
fi
[ "$(sha256sum "$zip" | cut -d' ' -f1)" = "$PLUGIN_SHA256" ] || { echo "setup: $zip does not match the pinned sha256" >&2; exit 1; }

rm -rf "$out/stage"
mkdir -p "$out/stage/keys" || exit 2
python3 -c '
import sys, zipfile
zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])
' "$zip" "$out/stage" || { echo "setup: could not unpack the plugin" >&2; exit 1; }
cp "$claims_src" "$out/stage/owl-oidc-claims.php"
cp test/wordpress/opl-production-like.php "$out/stage/opl-production-like.php"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$out/stage/keys/oidc.key" 2>/dev/null \
  && openssl rsa -in "$out/stage/keys/oidc.key" -pubout -out "$out/stage/keys/public.key" 2>/dev/null \
  || { echo "setup: could not generate the key pair" >&2; exit 1; }
# Throwaway test keys, read by www-data (uid 33) inside the container through a read-only bind mount.
chmod 755 "$out/stage" "$out/stage/keys"
chmod 644 "$out/stage/keys/"* "$out/stage/owl-oidc-claims.php" "$out/stage/opl-production-like.php"

rand() { python3 -c 'import secrets; print(secrets.token_hex(12))'; }
db_password=$(rand)
client_secret=$(rand)
admin_password=$(rand)
user_password=$(rand)
wp_url="http://127.0.0.1:$wp_port"

umask 077
cat > "$out/compose.env" <<EOF
COMPOSE_PROJECT_NAME=$name
WP_PORT=$wp_port
STAGE=$out/stage
DB_PASSWORD=$db_password
OWL_OIDC_CLIENT_SECRET=$client_secret
OWL_OIDC_REDIRECT_URI=$site_url/api/login/callback
EOF
umask 022

echo "== compose up ($name: wordpress on 127.0.0.1:$wp_port)"
$compose up -d --wait --wait-timeout 300 wordpress > "$out/compose-up.log" 2>&1 \
  || { tail -n 30 "$out/compose-up.log"; echo "setup: compose up failed" >&2; exit 1; }

wp() { $compose run --rm -T wpcli wp "$@"; }

i=0
until wp db check --skip-ssl >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "setup: wp-cli cannot reach the database" >&2; exit 1; }
  sleep 2
done

echo "== install WordPress, plugins, users"
{
  wp core install --url="$wp_url" --title="OWL test" --admin_user=wpadmin --admin_password="$admin_password" \
    --admin_email=admin@example.invalid --skip-email &&
  wp rewrite structure '/%postname%/' --hard &&
  wp user update wpadmin --display_name="Åsa Admin" &&
  wp user create zoe zoe@example.invalid --role=subscriber --user_pass="$user_password" --display_name="Zoë Müller" &&
  wp plugin activate openid-connect-server owl-oidc-claims &&
  wp user application-password create wpadmin opl-test --porcelain
} > "$out/wp-install.log" 2>&1 || { tail -n 30 "$out/wp-install.log"; echo "setup: WordPress install failed" >&2; exit 1; }

admin_id=$(wp user get wpadmin --field=ID 2>/dev/null | tr -d '\r\n')
user_id=$(wp user get zoe --field=ID 2>/dev/null | tr -d '\r\n')
[ -n "$admin_id" ] && [ -n "$user_id" ] || { echo "setup: could not read the user ids" >&2; exit 1; }

i=0
until curl -fsS -m 5 -o /dev/null "$wp_url/.well-known/openid-configuration" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -ge 30 ] && { echo "setup: the provider's discovery document does not answer at $wp_url" >&2; exit 1; }
  sleep 1
done

umask 077
cat > "$out/wp.env" <<EOF
WP_URL=$wp_url
WP_CLIENT_ID=owl-patch-library
WP_CLIENT_SECRET=$client_secret
WP_ADMIN_LOGIN=wpadmin
WP_ADMIN_PASSWORD=$admin_password
WP_ADMIN_ID=$admin_id
WP_ADMIN_NAME=Åsa Admin
WP_USER_LOGIN=zoe
WP_USER_PASSWORD=$user_password
WP_USER_ID=$user_id
WP_USER_NAME=Zoë Müller
EOF
echo "wp ready ($wp_url, administrator id $admin_id, user id $user_id)"
