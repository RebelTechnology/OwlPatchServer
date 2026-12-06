#!/bin/sh
# The foreground process of the test server's app container (test/testserver-containers.sh): the mock OIDC
# provider, the API and the front door, in one container. When one of them exits, the others are stopped and the
# container exits non-zero, so docker's restart policy starts it again. Runs inside the container; not for
# running by hand. Environment: see ts_start_app.
set -u
cd "$TS_ROOT" || exit 2
SITE="http://127.0.0.1:$TS_PORT"
# The address the browser uses (issue97): the tunnel's URL, or $SITE when there is no tunnel. The API's session
# cookie, the OIDC redirect and the provider's issuer use it; the API itself reaches the provider on loopback.
PUBLIC="${TS_PUBLIC_BASE:-$SITE}"
LOCAL_OIDC="http://127.0.0.1:$TS_OIDC_PORT"
pids=""

node test/preview/oidc-wrapper.js --port "$TS_OIDC_PORT" --base "$PUBLIC" --local "$LOCAL_OIDC" --users \
  --client-id opl-client --client-secret opl-client-secret >"$TS_OUT/idp.log" 2>&1 &
pids="$pids $!"

( cd api && \
  API_PORT="$TS_API_PORT" MONGO_CONNECTION_STRING="$TS_MONGO_URL" MONGO_COLLECTION=patches \
  PUBLIC_BASE_URL="$PUBLIC" SESSION_SECRET="$TS_SECRET" UPLOAD_PATH="$TS_OUT/uploads" \
  SYSEX_PATH="$TS_OUT/build" JS_PATH="$TS_OUT/build-js" C_PATH="$TS_OUT/build-c" JS_BUILD_TYPE=min \
  COMPILER_URL="$TS_COMPILER_URL" COMPILE_TIMEOUT="$TS_COMPILE_TIMEOUT" \
  OIDC_WORDPRESS_ISSUER="$LOCAL_OIDC" OIDC_WORDPRESS_CLIENT_ID=opl-client OIDC_WORDPRESS_CLIENT_SECRET=opl-client-secret \
  exec node bin/www ) >"$TS_OUT/api.log" 2>&1 &
pids="$pids $!"

FRONTDOOR_HOST=0.0.0.0 node test/preview-frontdoor.js "$TS_PORT" "$TS_API_PORT" "$TS_OIDC_PORT" >"$TS_OUT/front.log" 2>&1 &
pids="$pids $!"

stop() { for p in $pids; do kill "$p" 2>/dev/null; done; }
trap 'stop; exit 0' TERM INT
while :; do
  for p in $pids; do
    kill -0 "$p" 2>/dev/null || { echo "testserver-app: process $p exited; stopping" >&2; stop; exit 1; }
  done
  sleep 2
done
