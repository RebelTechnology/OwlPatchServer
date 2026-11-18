#!/bin/sh
# DEL3: the built SPA has no WordPress coupling left. The app serves at /, talks only to the
# patch library API, and logs in through the API's OIDC chooser. This check fails if the built
# output (spa/dist) refers to any WordPress admin/login/content endpoint or to the removed
# /session API.
#
# Forbidden, as an API or resource reference anywhere in dist: wp-admin, wp-login, admin-ajax,
# xmlrpc, /session, and wp-content (with the one allow-listed exception below).
#
# Allow-list (documented, grep-anchored so nothing else slips through):
#   - wp-content/uploads/patch-files : the legacy stored source-file path. The API still accepts
#     it while old patches are migrated (docs/api.md, "Uploads and source downloads"), so the
#     source-file fetcher recognises it. This is a data path, not WordPress coupling.
#   - the OIDC provider id "wordpress" in /api/login?provider=wordpress is a provider name, not a
#     WordPress endpoint; it does not match any forbidden token below, so no exception is needed.
#   - external navigation links to https://www.rebeltech.org/... in the page header/footer stay;
#     none of them contains a forbidden token.
set -eu
cd "$(dirname "$0")/../../spa"

# Build if a dist is not already there (10-spa-build.sh builds it first in a full gate run).
if [ ! -s dist/index.html ]; then
  [ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
  npm run build
fi
[ -s dist/index.html ] || { echo "dist/index.html missing"; exit 1; }
ls dist/assets/*.js > /dev/null 2>&1 || { echo "no JS bundle in dist/assets"; exit 1; }

status=0

# wp-content is forbidden except the allow-listed migration path. The bundle may escape slashes in
# string/regex literals (wp-content\/uploads\/patch-files), so drop backslashes before matching.
wpc=$(sed 's/\\//g' dist/index.html dist/assets/*.js 2>/dev/null \
  | grep -onE 'wp-content[^"'"'"'`) ]*' \
  | grep -vE 'wp-content/uploads/patch-files' || true)
if [ -n "$wpc" ]; then
  echo "built SPA refers to wp-content outside the allowed patch-files path:"
  echo "$wpc"
  status=1
fi

# The rest are forbidden outright.
for tok in 'wp-admin' 'wp-login' 'admin-ajax' 'xmlrpc' '/session'; do
  hits=$(sed 's/\\//g' dist/index.html dist/assets/*.js 2>/dev/null | grep -onF "$tok" || true)
  if [ -n "$hits" ]; then
    echo "built SPA refers to '$tok':"
    echo "$hits"
    status=1
  fi
done

if [ $status -eq 0 ]; then
  echo "no-wordpress ok (built SPA has no WordPress admin/login/content or /session coupling)"
fi
exit $status
