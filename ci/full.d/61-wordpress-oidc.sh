#!/bin/sh
# The deferred WordPress-OIDC check, with the cutover claims plugin: the real API (node, bin/www) on a throwaway Mongo,
# signing users in through a real, local WordPress (official wordpress and mariadb images, wp-cli) running
# Automattic's "OpenID Connect Server" plugin (pinned version and sha256, test/wordpress/setup.sh) and OwlServer's
# owl-oidc-claims.php. test/wordpress/flow.js logs an ordinary user and an administrator (display names with a
# space and a non-ASCII character) in through WordPress, checks the claims WordPress issues and /api/me
# (wpUserId, displayName, isAdmin), stars and creates a patch as the ordinary user, and logs out. Then `php -l` runs
# over every PHP file the OwlServer cutover commits touched. Everything is bound to 127.0.0.1; containers, the
# compose project and the images this run pulled are removed at the end. Slow: full gate only.
# Needs docker, node, python3, curl, openssl and the OwlServer worktree (OWLSERVER_DIR, default ../OwlServer):
# without OwlServer the check says SKIP and passes.
set -u
cd "$(dirname "$0")/../.." || exit 2
root=$(pwd)
fail() { echo "61-wordpress-oidc: $*" >&2; exit 1; }
for tool in docker node python3 curl openssl; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool not found"
done

owlserver=${OWLSERVER_DIR:-$root/../OwlServer}
if [ ! -f "$owlserver/web/wordpress/wp-content/plugins/owl-oidc-claims.php" ]; then
  echo "61-wordpress-oidc: SKIP: OwlServer not found at $owlserver (set OWLSERVER_DIR to its worktree)"
  exit 0
fi
OWLSERVER_DIR=$owlserver
export OWLSERVER_DIR
[ -d api/node_modules ] || (cd api && npm ci --no-audit --no-fund --prefer-offline) || exit 1

name=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-wpoidc
out=build/wordpress-oidc
rm -rf "$out"
mkdir -p "$out/uploads" || exit 2
pids=""
started=$(date +%s)

wp_image=wordpress:6-php8.2-apache
images="$wp_image wordpress:cli-php8.2 mariadb:10.11"
pulled=""
for image in $images; do
  docker image inspect "$image" >/dev/null 2>&1 || pulled="$pulled $image"
done

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1; done
  docker rm -f "$name-mongo" >/dev/null 2>&1
  test/wordpress/setup.sh down "$out" >/dev/null 2>&1
  [ -n "$pulled" ] && docker rmi $pulled >/dev/null 2>&1
  rm -rf "$out/uploads"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# php -l over every PHP file the OwlServer cutover commits touched (not the whole of wp-content, which holds
# code that is not ours).
echo "== php -l"
docker run --rm --network none -v "$owlserver/web/wordpress/wp-content:/src:ro" "$wp_image" sh -c '
  status=0
  for f in plugins/owl-oidc-claims.php themes/shopkeeper-child/functions.php plugins/owl-api-bridge.php plugins/owl-patch-uploader.php; do
    php -l "/src/$f" || status=1
  done
  exit $status' > "$out/php-lint.log" 2>&1
lint=$?
cat "$out/php-lint.log"
[ "$lint" -eq 0 ] || fail "php -l found errors"

ports=$(python3 -c '
import socket
s = [socket.socket() for _ in range(4)]
for x in s: x.bind(("127.0.0.1", 0))
print(*[x.getsockname()[1] for x in s])
') || exit 2
set -- $ports
mongo_port=$1 api_port=$2 wp_port=$3 site_port=$4
site="http://127.0.0.1:$site_port"
wp="http://127.0.0.1:$wp_port"

echo "== mongo ($name-mongo on 127.0.0.1:$mongo_port)"
docker rm -f "$name-mongo" >/dev/null 2>&1
docker run -d --name "$name-mongo" -p "127.0.0.1:$mongo_port:27017" --tmpfs /data/db mongo:4.4 \
  mongod --bind_ip_all --nojournal > "$out/mongo.id" 2>&1 || { cat "$out/mongo.id"; fail "could not start mongo"; }
i=0
until docker exec "$name-mongo" mongo --quiet --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && fail "mongo did not come up"
  sleep 1
done

echo "== WordPress (test/wordpress/setup.sh)"
test/wordpress/setup.sh up "$out" "$wp_port" "$site"
status=$?
if [ "$status" -eq 3 ]; then
  echo "61-wordpress-oidc: SKIP: the OpenID Connect Server plugin could not be fetched (no network?)"
  exit 0
fi
[ "$status" -eq 0 ] || fail "WordPress did not come up"
client_secret=$(sed -n 's/^WP_CLIENT_SECRET=//p' "$out/wp.env")

echo "== API, proxy"
(
  cd api || exit 2
  NODE_ENV=staging API_PORT="$api_port" \
  MONGO_CONNECTION_STRING="mongodb://127.0.0.1:$mongo_port/owl_wp" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$site" SESSION_SECRET="wp-oidc-session-secret-0123456789" \
  UPLOAD_PATH="$root/$out/uploads" \
  OIDC_WORDPRESS_ISSUER="$wp" OIDC_WORDPRESS_CLIENT_ID=owl-patch-library OIDC_WORDPRESS_CLIENT_SECRET="$client_secret" \
  PATCH_BUILDER_PATH=/nonexistent/patch-builder.php HEAVY_BUILD_SCRIPT_PATH=/nonexistent/compile-heavy.sh \
  BUILD_SOURCE_PATH="$root/$out/build-src" BUILD_TEMP_PATH="$root/$out/build-tmp" \
  SYSEX_PATH="$root/$out/build" JS_PATH="$root/$out/build-js" C_PATH="$root/$out/build-c" JS_BUILD_TYPE=min \
  exec node bin/www
) > "$out/api.log" 2>&1 &
pids="$pids $!"
node test/oidc/site-proxy.js "$site_port" "$api_port" > "$out/proxy.log" 2>&1 &
pids="$pids $!"
i=0
until curl -fsS -m 3 -o /dev/null "$site/api/patches" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -ge 40 ] && { tail -n 30 "$out/api.log" "$out/proxy.log"; fail "the API or proxy did not come up"; }
  sleep 1
done

echo "== flow"
SITE_URL="$site" WP_ENV="$root/$out/wp.env" CLAIMS_OUT="$root/$out/claims.json" \
  node test/wordpress/flow.js > "$out/flow.log" 2>&1
status=$?
cat "$out/flow.log"
# PHP errors WordPress logged during the run (WP_DEBUG logs to the container's stderr, not into pages).
test/wordpress/setup.sh logs "$out" > "$out/wordpress.log" 2>&1
php_errors=$(grep -E 'PHP (Fatal|Parse) error|PHP Warning' "$out/wordpress.log" | head -n 10)
if [ "$status" -ne 0 ]; then
  echo "--- api.log (tail)"; tail -n 30 "$out/api.log"
  echo "--- wordpress.log (tail)"; tail -n 30 "$out/wordpress.log"
  fail "the flow failed"
fi
[ -z "$php_errors" ] || { echo "$php_errors"; fail "WordPress logged PHP errors"; }
echo "61-wordpress-oidc: ok ($(( $(date +%s) - started ))s; claims in $out/claims.json)"
