#!/bin/sh
# The test server's containers (issue56), sourced by test/testserver-serve.sh and by ci/quick.d/52-testserver.sh
# (which runs it with docker stubbed and checks the options). Every part of the server is a container with
# --restart unless-stopped, so none of it belongs to the session that started it, and it comes back when docker
# restarts (as pd-editor's bin/demoserver does):
#
#   <name>-mongo      mongo:4.4, data in a bind mount $TS_STATE/mongo (so a docker restart keeps the patches),
#                     on <name>-net; its port is published on 127.0.0.1 (random) only for the loader on the host
#   <name>-compiler   the compiler image, on <name>-compiler-net, an --internal network (no route out), so the
#                     compiler is as offline as with --network none; the app reaches it by name
#   <name>-app        node image, test/testserver-app.sh: mock OIDC, API and front door; on <name>-net and
#                     <name>-compiler-net; the front door's port is published as 127.0.0.1:<port>:<port>
#
# Needs: TS_NAME (container prefix), TS_PORT (web port), TS_ROOT (the exported site; mounted at the same path),
# TS_STATE (state dir), TS_OUT (data directory, under TS_ROOT), TS_COMPILER_IMAGE, TS_SECRET. Optional:
# TS_PUBLIC_BASE (the URL the browser uses: the tunnel's, default http://127.0.0.1:<port>; issue97),
# TS_NODE_IMAGE (default node:26-bookworm-slim, the one the API image uses), TS_MONGO_IMAGE (mongo:4.4).
# No named volumes, no privileged mode, nothing published beyond 127.0.0.1.

TS_NODE_IMAGE=${TS_NODE_IMAGE:-node:26-bookworm-slim}
TS_MONGO_IMAGE=${TS_MONGO_IMAGE:-mongo:4.4}
TS_API_PORT=3000
TS_OIDC_PORT=3001

ts_remove() {
  docker rm -f "$TS_NAME-app" "$TS_NAME-compiler" "$TS_NAME-mongo" >/dev/null 2>&1
  docker network rm "$TS_NAME-net" "$TS_NAME-compiler-net" >/dev/null 2>&1
  return 0
}

ts_start_mongo() {
  mkdir -p "$TS_STATE/mongo" || return 1
  docker network create "$TS_NAME-net" >/dev/null || return 1
  docker run -d --name "$TS_NAME-mongo" --restart unless-stopped --network "$TS_NAME-net" \
    --user "$(id -u):$(id -g)" -p 127.0.0.1::27017 -v "$TS_STATE/mongo:/data/db" \
    --cap-drop ALL --security-opt no-new-privileges \
    "$TS_MONGO_IMAGE" mongod --bind_ip_all --nojournal || return 1
}

ts_start_compiler() {
  docker network create --internal "$TS_NAME-compiler-net" >/dev/null || return 1
  docker run -d --init --name "$TS_NAME-compiler" --restart unless-stopped --network "$TS_NAME-compiler-net" \
    --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
    --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
    -v "$TS_ROOT/compiler/test:/check:ro" \
    "$TS_COMPILER_IMAGE" || return 1
}

ts_start_app() {
  docker create --name "$TS_NAME-app" --restart unless-stopped --network "$TS_NAME-net" \
    --user "$(id -u):$(id -g)" -p "127.0.0.1:$TS_PORT:$TS_PORT" \
    --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
    -v "$TS_ROOT:$TS_ROOT" -w "$TS_ROOT" \
    -e NODE_ENV=staging -e HOME=/tmp \
    -e "TS_ROOT=$TS_ROOT" -e "TS_OUT=$TS_OUT" -e "TS_PORT=$TS_PORT" -e "TS_API_PORT=$TS_API_PORT" -e "TS_OIDC_PORT=$TS_OIDC_PORT" \
    -e "TS_PUBLIC_BASE=${TS_PUBLIC_BASE:-http://127.0.0.1:$TS_PORT}" -e "TS_SECRET=$TS_SECRET" -e "TS_MONGO_URL=mongodb://$TS_NAME-mongo:27017/owl_preview" \
    -e "TS_COMPILER_URL=http://$TS_NAME-compiler:8080" -e "TS_COMPILE_TIMEOUT=$TS_COMPILE_TIMEOUT" \
    "$TS_NODE_IMAGE" sh test/testserver-app.sh || return 1
  docker network connect "$TS_NAME-compiler-net" "$TS_NAME-app" || return 1
  docker start "$TS_NAME-app" >/dev/null || return 1
}
