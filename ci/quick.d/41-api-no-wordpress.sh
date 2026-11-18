#!/bin/sh
# DEL2: the API has no WordPress coupling left: no XML-RPC client, JWT, API key, upload secret, WordPress
# cookie or admin-ajax in its code, configuration or dependencies. ("wordpress" as an OIDC provider name and
# `wordpressId` as the stored author id stay.)
set -eu
cd "$(dirname "$0")/../../api"
pattern='jsonwebtoken|xmlrpc|xml-rpc|wordpress_logged_in|admin-ajax|wordpress-bridge|JWT_SECRET|API_KEY|PATCH_UPLOAD_SECRET|(^|[^A-Z_])WORDPRESS_[A-Z_]+|PATCH_SOURCE_URL_FRAGMENT|API_USER|AUTH_TYPE_|require\(.wordpress.\)|"scmp"|"wordpress"'
found=$(grep -rnE "$pattern" . \
  --exclude-dir=node_modules --exclude-dir=build --exclude=package-lock.json --exclude-dir=test || true)
if [ -n "$found" ]; then
  echo "$found"
  echo "41-api-no-wordpress: WordPress/JWT/API-key code or settings are still in api/" >&2
  exit 1
fi
if [ -e routes/session.js ] || [ -e lib/wordpress-bridge.js ] || [ -d middleware/auth ]; then
  echo "41-api-no-wordpress: a removed file is back" >&2
  exit 1
fi
echo "41-api-no-wordpress: ok"
