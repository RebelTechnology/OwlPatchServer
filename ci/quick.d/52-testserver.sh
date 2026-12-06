#!/bin/sh
# bin/testserver (issue37), offline: with docker and tunnel stubbed and the stack replaced by a tiny HTTP
# server, ensure brings it up from nothing and prints "ensure: OK", status shows the commit and the tunnel
# URL, a second ensure changes nothing, a new commit restarts it, --safe only starts what is missing, and
# stop removes the server and the tunnel. No real tunnel, no real stack, no port 8750.
set -u
cd "$(dirname "$0")/../.." || exit 2
ROOT=$(pwd)
command -v python3 >/dev/null 2>&1 || { echo "52-testserver: python3 not found" >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "52-testserver: git not found" >&2; exit 1; }
out=$ROOT/build/testserver-check
rm -rf "$out"; mkdir -p "$out/bin" "$out/wt" "$out/state" || exit 2
TS="$ROOT/bin/testserver"
cleanup() { TESTSERVER_STATE_DIR="$out/state" "$TS" stop >/dev/null 2>&1; rm -rf "$out"; }
trap cleanup EXIT
fail() { echo "52-testserver: $*" >&2; exit 1; }

PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')

# stubs: docker logs its calls and plays the containers (marker files "exists" and "running", and a detached
# HTTP server standing for the app container, which docker rm and stop end and docker start starts again);
# tunnel create stays in the foreground and registers itself, list prints its row
cat > "$out/bin/docker" <<EOF
#!/bin/sh
echo "docker \$*" >> "$out/docker.calls"
serve() { python3 -m http.server "\$(cat "$out/port")" --bind 127.0.0.1 >/dev/null 2>&1 </dev/null 9>&- & echo \$! > "$out/http.pid"; touch "$out/running"; }
unserve() { [ -f "$out/http.pid" ] && kill "\$(cat "$out/http.pid")" 2>/dev/null; rm -f "$out/http.pid" "$out/running"; }
case "\$1" in
  inspect) [ -f "$out/exists" ] || exit 1
           case "\$*" in *State.Running*) if [ -f "$out/running" ]; then echo true; else echo false; fi ;; *) echo abc123 ;; esac ;;
  rm) unserve; rm -f "$out/exists" ;;
  stop) unserve ;;
  start) [ -f "$out/exists" ] && serve ;;
esac
exit 0
EOF
cat > "$out/bin/tunnel" <<EOF
#!/bin/sh
case "\$1" in
  create) echo "create \$*" >> "$out/tunnel.calls"; echo "\$2" > "$out/tunnel.port"
          trap 'rm -f "$out/tunnel.port"; exit 0' TERM INT
          while :; do sleep 1; done ;;
  list) [ -f "$out/tunnel.port" ] && echo "opl eu-west-1 1m \$(cat "$out/tunnel.port") 1 host 0.0.0.0 owner https://stub-opl.example.test" ; exit 0 ;;
esac
EOF
cat > "$out/bin/serve" <<EOF
#!/bin/sh
echo "serve \$PREVIEW_WEB_PORT \$TESTSERVER_COMMIT \$TESTSERVER_PUBLIC_BASE" >> "$out/serve.calls"
echo "\$PREVIEW_WEB_PORT" > "$out/port"
touch "$out/exists"
docker start testserver-app
echo "\$TESTSERVER_PUBLIC_BASE" > "\$TESTSERVER_STATE/public-base"
echo "\$TESTSERVER_COMMIT" > "\$TESTSERVER_STATE/ready"
EOF
# the in-browser compiler build (issue107) is stubbed here; ci/quick.d/56-testserver-pdlang.sh covers it
cat > "$out/bin/pdlang-build" <<EOF
#!/bin/sh
if [ "\$1" = --candidates ]; then echo 1111111111111111111111111111111111111111; exit 0; fi
mkdir -p "\$1/1111111111111111111111111111111111111111" && echo '{"version": "1111111111111111111111111111111111111111"}' > "\$1/version.json"
EOF
chmod +x "$out/bin/"*
PATH="$out/bin:$PATH"; export PATH

# a worktree with two commits
git -C "$out/wt" init -q . && git -C "$out/wt" config user.email t@example.test && git -C "$out/wt" config user.name t || fail "git init"
echo one > "$out/wt/f"; git -C "$out/wt" add f; git -C "$out/wt" commit -q -m one || fail "commit one"
c1=$(git -C "$out/wt" rev-parse HEAD)

export TESTSERVER_PORT=$PORT TESTSERVER_WORKTREE="$out/wt" TESTSERVER_STATE_DIR="$out/state" \
  TESTSERVER_TUNNEL_BIN="$out/bin/tunnel" TESTSERVER_SERVE_CMD="$out/bin/serve" TESTSERVER_WAIT=30 \
  TESTSERVER_PDLANG_SCRIPT="$out/bin/pdlang-build"
unset LOOP_ROOT_UNUSED

"$TS" status > "$out/s0" 2>&1 && fail "status succeeded with nothing running"
"$TS" ensure > "$out/e1" 2>&1 || { cat "$out/e1"; fail "ensure from nothing failed"; }
tail -n 1 "$out/e1" | grep -qx 'ensure: OK' || { cat "$out/e1"; fail "ensure did not end in 'ensure: OK'"; }
"$TS" status > "$out/s1" 2>&1 || { cat "$out/s1"; fail "status failed after ensure"; }
grep -q "$(printf '%s' "$c1" | cut -c1-9)" "$out/s1" || { cat "$out/s1"; fail "status does not show the commit"; }
grep -q 'https://stub-opl.example.test' "$out/s1" || { cat "$out/s1"; fail "status does not show the tunnel URL"; }
grep -q "create $PORT --name opl" "$out/tunnel.calls" || fail "tunnel not created with 'create $PORT --name opl'"
grep -q -- '--allow' "$out/tunnel.calls" && fail "tunnel created with --allow"
curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$PORT/" || fail "the stub server does not answer on 127.0.0.1:$PORT"
# issue97: the tunnel is up before the server starts and its URL is the server's public base (sign-in through the tunnel)
grep -q "^serve $PORT $c1 https://stub-opl.example.test\$" "$out/serve.calls" || { cat "$out/serve.calls"; fail "the server was not started with the tunnel's URL as its public base"; }
grep -q 'public base https://stub-opl.example.test' "$out/s1" || { cat "$out/s1"; fail "status does not show the public base"; }

# a second ensure changes nothing
"$TS" ensure > "$out/e2" 2>&1 || { cat "$out/e2"; fail "second ensure failed"; }
tail -n 1 "$out/e2" | grep -qx 'ensure: OK' || fail "second ensure not OK"
[ "$(wc -l < "$out/serve.calls")" = 1 ] || fail "second ensure restarted the server"
[ "$(wc -l < "$out/tunnel.calls")" = 1 ] || fail "second ensure created another tunnel"

# the tunnel's URL changes (a new tunnel name or host): ensure --safe leaves the server, ensure restarts it with the new base
sed -i 's#https://stub-opl.example.test#https://other-opl.example.test#' "$out/bin/tunnel"
"$TS" ensure --safe > "$out/e2b" 2>&1 || { cat "$out/e2b"; fail "ensure --safe after the tunnel URL changed failed"; }
[ "$(wc -l < "$out/serve.calls")" = 1 ] || fail "ensure --safe restarted the server for a new public base"
"$TS" ensure > "$out/e2c" 2>&1 || { cat "$out/e2c"; fail "ensure after the tunnel URL changed failed"; }
[ "$(wc -l < "$out/serve.calls")" = 2 ] || fail "ensure did not restart the server for a new public base"
tail -n 1 "$out/serve.calls" | grep -q " https://other-opl.example.test\$" || fail "the restart did not take the new public base"
"$TS" ensure > "$out/e2d" 2>&1 || fail "ensure after the restart failed"
[ "$(wc -l < "$out/serve.calls")" = 2 ] || fail "a second ensure restarted the server again"
sed -i 's#https://other-opl.example.test#https://stub-opl.example.test#' "$out/bin/tunnel"
"$TS" ensure > "$out/e2e" 2>&1 || fail "ensure back to the first tunnel URL failed"
[ "$(wc -l < "$out/serve.calls")" = 3 ] || fail "ensure did not restart the server for the first public base again"
# a new commit: --safe leaves it, ensure restarts it
echo two > "$out/wt/f"; git -C "$out/wt" commit -q -am two || fail "commit two"
c2=$(git -C "$out/wt" rev-parse HEAD)
"$TS" ensure --safe > "$out/e3" 2>&1 || { cat "$out/e3"; fail "ensure --safe failed"; }
tail -n 1 "$out/e3" | grep -qx 'ensure: OK' || fail "ensure --safe not OK"
[ "$(wc -l < "$out/serve.calls")" = 3 ] || fail "ensure --safe restarted the server"
"$TS" status > "$out/s2" 2>&1 && fail "status succeeded while serving an older commit"
"$TS" ensure > "$out/e4" 2>&1 || { cat "$out/e4"; fail "ensure after a new commit failed"; }
tail -n 1 "$out/e4" | grep -qx 'ensure: OK' || fail "ensure after a new commit not OK"
[ "$(wc -l < "$out/serve.calls")" = 4 ] || fail "ensure did not restart on a new commit"
[ "$(cat "$out/state/ready")" = "$c2" ] || fail "not serving the new commit"
[ "$(wc -l < "$out/tunnel.calls")" = 1 ] || fail "the restart created another tunnel"
grep -q 'rm -f testserver-app testserver-compiler testserver-mongo' "$out/docker.calls" || fail "stop/restart did not remove the containers"

# the server belongs to no process of the session: the starting script has exited, yet the server answers
sleep 1
[ ! -f "$out/state/server.pid" ] || fail "the starting script's pid file is left behind"
curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$PORT/" || fail "the server stopped with the starting script"

# docker restarted and left the containers stopped: ensure --safe starts them again, without serving again
"$out/bin/docker" stop testserver-app
curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && fail "the stubbed container did not stop"
"$TS" status >/dev/null 2>&1 && fail "status succeeded with the containers stopped"
"$TS" ensure --safe > "$out/e7" 2>&1 || { cat "$out/e7"; fail "ensure --safe with stopped containers failed"; }
tail -n 1 "$out/e7" | grep -qx 'ensure: OK' || { cat "$out/e7"; fail "ensure --safe with stopped containers not OK"; }
[ "$(wc -l < "$out/serve.calls")" = 4 ] || fail "ensure rebuilt the server instead of starting the stopped containers"
grep -q '^docker start testserver-mongo testserver-compiler testserver-app' "$out/docker.calls" || fail "ensure did not docker start the containers"
curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$PORT/" || fail "the server does not answer after its containers were started"

# --safe from nothing starts what is missing
"$TS" stop > "$out/st" 2>&1 || { cat "$out/st"; fail "stop failed"; }
[ ! -f "$out/state/ready" ] || fail "stop left the server marker"
curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && fail "the server still answers after stop"
[ ! -f "$out/tunnel.port" ] || fail "the tunnel is still up after stop"
"$TS" ensure --safe > "$out/e5" 2>&1 || { cat "$out/e5"; fail "ensure --safe from nothing failed"; }
tail -n 1 "$out/e5" | grep -qx 'ensure: OK' || { cat "$out/e5"; fail "ensure --safe from nothing not OK"; }
"$TS" status >/dev/null 2>&1 || fail "status failed after ensure --safe"

# no tunnel command: the public base is the local origin
"$TS" stop >/dev/null 2>&1
TESTSERVER_TUNNEL_BIN="$out/bin/no-such-tunnel" "$TS" ensure > "$out/e8" 2>&1 || { cat "$out/e8"; fail "ensure without a tunnel failed"; }
tail -n 1 "$out/serve.calls" | grep -q " http://127.0.0.1:$PORT\$" || { tail -n 2 "$out/serve.calls"; fail "without a tunnel the public base is not the local origin"; }

# a server that cannot start is reported
"$TS" stop >/dev/null 2>&1
TESTSERVER_SERVE_CMD=false TESTSERVER_WAIT=5 "$TS" ensure > "$out/e6" 2>&1 && fail "ensure succeeded with a server that exits"
tail -n 1 "$out/e6" | grep -q '^ensure: FAILED' || { cat "$out/e6"; fail "failed ensure did not end in 'ensure: FAILED'"; }

grep -v '^ *#' "$TS" | grep -q -- '--allow' && fail "bin/testserver passes --allow"

# the containers' options (test/testserver-containers.sh) with docker recording its calls
"$TS" stop >/dev/null 2>&1
cat > "$out/bin/docker" <<EOF
#!/bin/sh
echo "docker \$*" >> "$out/opts.calls"
EOF
mkdir -p "$out/opts-state"
( . "$ROOT/test/testserver-containers.sh"
  TS_NAME=ts TS_PORT=8750 TS_ROOT=/site TS_STATE="$out/opts-state" TS_OUT=/site/build TS_COMPILER_IMAGE=opl-compiler:x \
    TS_SECRET=s TS_COMPILE_TIMEOUT=60
  ts_start_compiler && ts_start_mongo && ts_start_app ) > "$out/opts.out" 2>&1 || { cat "$out/opts.out"; fail "starting the containers failed"; }
for c in ts-mongo ts-compiler ts-app; do
  grep -E "^docker (run|create) .*--name $c " "$out/opts.calls" | grep -q -- '--restart unless-stopped' \
    || fail "container $c has no --restart unless-stopped"
done
[ "$(grep -cE '^docker (run|create) ' "$out/opts.calls")" = 3 ] || fail "expected three containers"
grep -E '^docker (run|create) ' "$out/opts.calls" | grep -- '-p ' | grep -qv -- '-p 127.0.0.1:' && fail "a published port is not bound to 127.0.0.1"
grep -E '^docker (run|create) ' "$out/opts.calls" | grep -q -- '-p 127.0.0.1:8750:8750' || fail "the web port is not published as 127.0.0.1:8750:8750"
grep -E '^docker (run|create) ' "$out/opts.calls" | grep -qE -- '--privileged|--network host|-p [0-9]+:|-p 0\.0\.0\.0' && fail "a container is privileged, on the host network or published beyond loopback"
grep -E '^docker (run|create) ' "$out/opts.calls" | grep -qE -- '-v [A-Za-z0-9_.-]+:' && fail "a named volume is used"
grep -q 'network create --internal ts-compiler-net' "$out/opts.calls" || fail "the compiler's network is not internal"
grep -E '^docker run .*--name ts-compiler ' "$out/opts.calls" | grep -q -- '--network ts-compiler-net' || fail "the compiler is not on the internal network"
grep -q 'network connect ts-compiler-net ts-app' "$out/opts.calls" || fail "the app is not connected to the compiler's network"
grep -E '^docker run .*--name ts-mongo ' "$out/opts.calls" | grep -q -- "-v $out/opts-state/mongo:/data/db" || fail "mongo's data is not a bind mount in the state dir"
grep -E '^docker (run|create) .*--name ts-app ' "$out/opts.calls" | grep -q -- '-e TS_PUBLIC_BASE=http://127.0.0.1:8750 ' || fail "the app container is not given the public base (default the local origin)"
grep -q 'start ts-app' "$out/opts.calls" || fail "the app container is not started"
echo "52-testserver: ok"
