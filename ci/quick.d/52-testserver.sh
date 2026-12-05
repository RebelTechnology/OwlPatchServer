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

# stubs: docker only logs; tunnel create stays in the foreground and registers itself, list prints its row
cat > "$out/bin/docker" <<EOF
#!/bin/sh
echo "docker \$*" >> "$out/docker.calls"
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
echo "\$TESTSERVER_COMMIT" > "\$TESTSERVER_STATE/ready"
echo "serve \$PREVIEW_WEB_PORT \$TESTSERVER_COMMIT" >> "$out/serve.calls"
exec python3 -m http.server "\$PREVIEW_WEB_PORT" --bind 127.0.0.1
EOF
chmod +x "$out/bin/"*
PATH="$out/bin:$PATH"; export PATH

# a worktree with two commits
git -C "$out/wt" init -q . && git -C "$out/wt" config user.email t@example.test && git -C "$out/wt" config user.name t || fail "git init"
echo one > "$out/wt/f"; git -C "$out/wt" add f; git -C "$out/wt" commit -q -m one || fail "commit one"
c1=$(git -C "$out/wt" rev-parse HEAD)

export TESTSERVER_PORT=$PORT TESTSERVER_WORKTREE="$out/wt" TESTSERVER_STATE_DIR="$out/state" \
  TESTSERVER_TUNNEL_BIN="$out/bin/tunnel" TESTSERVER_SERVE_CMD="$out/bin/serve" TESTSERVER_WAIT=30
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

# a second ensure changes nothing
"$TS" ensure > "$out/e2" 2>&1 || { cat "$out/e2"; fail "second ensure failed"; }
tail -n 1 "$out/e2" | grep -qx 'ensure: OK' || fail "second ensure not OK"
[ "$(wc -l < "$out/serve.calls")" = 1 ] || fail "second ensure restarted the server"
[ "$(wc -l < "$out/tunnel.calls")" = 1 ] || fail "second ensure created another tunnel"

# a new commit: --safe leaves it, ensure restarts it
echo two > "$out/wt/f"; git -C "$out/wt" commit -q -am two || fail "commit two"
c2=$(git -C "$out/wt" rev-parse HEAD)
"$TS" ensure --safe > "$out/e3" 2>&1 || { cat "$out/e3"; fail "ensure --safe failed"; }
tail -n 1 "$out/e3" | grep -qx 'ensure: OK' || fail "ensure --safe not OK"
[ "$(wc -l < "$out/serve.calls")" = 1 ] || fail "ensure --safe restarted the server"
"$TS" status > "$out/s2" 2>&1 && fail "status succeeded while serving an older commit"
"$TS" ensure > "$out/e4" 2>&1 || { cat "$out/e4"; fail "ensure after a new commit failed"; }
tail -n 1 "$out/e4" | grep -qx 'ensure: OK' || fail "ensure after a new commit not OK"
[ "$(wc -l < "$out/serve.calls")" = 2 ] || fail "ensure did not restart on a new commit"
[ "$(cat "$out/state/ready")" = "$c2" ] || fail "not serving the new commit"
[ "$(wc -l < "$out/tunnel.calls")" = 1 ] || fail "the restart created another tunnel"
grep -q 'rm -f testserver-compiler testserver-mongo' "$out/docker.calls" || fail "stop/restart did not remove the containers"

# --safe from nothing starts what is missing
"$TS" stop > "$out/st" 2>&1 || { cat "$out/st"; fail "stop failed"; }
[ ! -f "$out/state/ready" ] || fail "stop left the server marker"
curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && fail "the server still answers after stop"
[ ! -f "$out/tunnel.port" ] || fail "the tunnel is still up after stop"
"$TS" ensure --safe > "$out/e5" 2>&1 || { cat "$out/e5"; fail "ensure --safe from nothing failed"; }
tail -n 1 "$out/e5" | grep -qx 'ensure: OK' || { cat "$out/e5"; fail "ensure --safe from nothing not OK"; }
"$TS" status >/dev/null 2>&1 || fail "status failed after ensure --safe"

# a server that cannot start is reported
"$TS" stop >/dev/null 2>&1
TESTSERVER_SERVE_CMD=false TESTSERVER_WAIT=5 "$TS" ensure > "$out/e6" 2>&1 && fail "ensure succeeded with a server that exits"
tail -n 1 "$out/e6" | grep -q '^ensure: FAILED' || { cat "$out/e6"; fail "failed ensure did not end in 'ensure: FAILED'"; }

grep -v '^ *#' "$TS" | grep -q -- '--allow' && fail "bin/testserver passes --allow"
echo "52-testserver: ok"
