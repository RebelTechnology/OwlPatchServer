#!/bin/sh
# bin/testserver installs the in-browser compiler (issue107), with the 15 minute build stubbed
# (PDLANG_WASM_BUILDER of scripts/build-pdlang-wasm.sh) and docker, the tunnel and the stack stubbed as in
# 52-testserver.sh: ensure builds the pdlang-loop tip and installs it where the serving script copies it from; a
# second ensure builds nothing; a tip that does not build is remembered and the newest one that does stays (and ensure
# says so); the next tip is built and copied into the running server without a restart; --safe never builds over an
# installed one. The real build is ci/full.d/76-pdlang-wasm-build.sh.
set -u
cd "$(dirname "$0")/../.." || exit 2
ROOT=$(pwd)
command -v python3 >/dev/null 2>&1 || { echo "56-testserver-pdlang: python3 not found" >&2; exit 1; }
out=$ROOT/build/testserver-pdlang-check
rm -rf "$out"; mkdir -p "$out/bin" "$out/wt" "$out/state" "$out/pdlang" || exit 2
TS="$ROOT/bin/testserver"
cleanup() { TESTSERVER_STATE_DIR="$out/state" "$TS" stop >/dev/null 2>&1; rm -rf "$out"; }
trap cleanup EXIT
fail() { echo "56-testserver-pdlang: $*" >&2; exit 1; }

PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')

cat > "$out/bin/docker" <<EOF
#!/bin/sh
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
# the serving script: records the pdlang dir it was given and copies it into spa/dist/pdlang as the real one does
cat > "$out/bin/serve" <<EOF
#!/bin/sh
echo "serve \$TESTSERVER_COMMIT \$TESTSERVER_PDLANG_DIR" >> "$out/serve.calls"
echo "\$PREVIEW_WEB_PORT" > "$out/port"
mkdir -p spa/dist && cp -R "\$TESTSERVER_PDLANG_DIR" spa/dist/pdlang || exit 1
touch "$out/exists"
docker start testserver-app
echo "\$TESTSERVER_PUBLIC_BASE" > "\$TESTSERVER_STATE/public-base"
echo "\$TESTSERVER_COMMIT" > "\$TESTSERVER_STATE/ready"
EOF
# the build: fails for a commit named in $out/failing, else writes a fake pdlang.js and pdlang.wasm
cat > "$out/bin/builder" <<EOF
#!/bin/sh
c=\$(git -C "\$1" rev-parse HEAD)
echo "\$c" >> "$out/runs"
if grep -q "\$c" "$out/failing" 2>/dev/null; then echo "stub: this commit does not build" >&2; exit 1; fi
head -c 100000 /dev/zero > "\$2/pdlang.wasm"
echo "\$c" >> "\$2/pdlang.wasm"
echo "// factory" > "\$2/pdlang.js"
EOF
chmod +x "$out/bin/"*
PATH="$out/bin:$PATH"; export PATH

git -C "$out/wt" init -q . && git -C "$out/wt" config user.email t@example.test && git -C "$out/wt" config user.name t || fail "git init"
echo one > "$out/wt/f"; git -C "$out/wt" add f; git -C "$out/wt" commit -q -m one || fail "commit one"
P=$out/pdlang
git init -q -b pdlang-loop "$P"; git -C "$P" config user.email t@example.test; git -C "$P" config user.name t
pcommit() { echo "$1" > "$P/f"; git -C "$P" add f; git -C "$P" commit -q -m "$1"; git -C "$P" rev-parse HEAD; }
p1=$(pcommit one)

export TESTSERVER_PORT=$PORT TESTSERVER_WORKTREE="$out/wt" TESTSERVER_STATE_DIR="$out/state" \
  TESTSERVER_TUNNEL_BIN="$out/none" TESTSERVER_SERVE_CMD="$out/bin/serve" TESTSERVER_WAIT=30 \
  PDLANG_REPO="$P" PDLANG_WASM_CACHE="$out/cache" PDLANG_WASM_WORK="$out/work" PDLANG_WASM_BUILDER="$out/bin/builder"
unset PDLANG_COMMIT
installed() { sed -n 's/.*"version": *"\([0-9a-f]*\)".*/\1/p' "$1"; }
runs() { if [ -f "$out/runs" ]; then wc -l < "$out/runs" | tr -d ' '; else echo 0; fi; }
ok() { tail -n 1 "$1" | grep -qx 'ensure: OK' || { cat "$1"; fail "$2: ensure did not end in 'ensure: OK'"; }; }

# 1. from nothing: the tip is built, installed in the state dir, and handed to the serving script
"$TS" ensure > "$out/e1" 2>&1 || { cat "$out/e1"; fail "ensure from nothing failed"; }
ok "$out/e1" first
[ "$(installed "$out/state/pdlang/version.json")" = "$p1" ] || { cat "$out/e1"; fail "version.json in the state dir is not the tip"; }
for f in pdlang.js pdlang.wasm.gz pdlang.wasm.br SHA256SUMS; do [ -s "$out/state/pdlang/$p1/$f" ] || fail "$f not installed"; done
grep -q "^serve [0-9a-f]* $out/state/pdlang\$" "$out/serve.calls" || { cat "$out/serve.calls"; fail "the serving script was not given the pdlang dir"; }
[ "$(installed "$out/state/site/spa/dist/pdlang/version.json")" = "$p1" ] || fail "the served SPA has no pdlang $p1"
grep -q "pdlang $(printf '%s' "$p1" | cut -c1-9) (the pdlang-loop tip) installed" "$out/e1" || { cat "$out/e1"; fail "ensure does not say it installed the tip"; }
"$TS" status 2>&1 | grep -q "^pdlang: *$p1" || fail "status does not show the pdlang commit"
[ "$(runs)" -eq 1 ] || fail "expected one build, got $(runs)"

# 2. nothing to do: no build, nothing restarted
"$TS" ensure > "$out/e2" 2>&1 || { cat "$out/e2"; fail "second ensure failed"; }
ok "$out/e2" second
[ "$(runs)" -eq 1 ] || fail "the second ensure built again"
[ "$(wc -l < "$out/serve.calls" | tr -d ' ')" -eq 1 ] || fail "the second ensure restarted the server"
grep -q "already installed" "$out/e2" || { cat "$out/e2"; fail "the second ensure does not say it is installed"; }

# 3. a tip that does not build: kept out, the installed one stays, ensure says so, and it is not tried again
p2=$(pcommit two)
echo "$p2" > "$out/failing"
"$TS" ensure > "$out/e3" 2>&1 || { cat "$out/e3"; fail "ensure failed when the tip did not build"; }
ok "$out/e3" third
[ "$(installed "$out/state/pdlang/version.json")" = "$p1" ] || fail "the installed compiler changed when the tip did not build"
grep -q "pdlang $(printf '%s' "$p2" | cut -c1-9) did not build" "$out/e3" || { cat "$out/e3"; fail "ensure does not name the commit that did not build"; }
grep -q "the newest pdlang-loop commit that builds; the tip $(printf '%s' "$p2" | cut -c1-9) does not" "$out/e3" || { cat "$out/e3"; fail "ensure does not say it uses an older commit"; }
[ "$(runs)" -eq 2 ] || fail "expected the failing build to run once, got $(runs) runs in all"
"$TS" ensure > "$out/e3b" 2>&1 || fail "ensure failed after a bad tip"
[ "$(runs)" -eq 2 ] || fail "a commit that did not build was tried again"
grep -q "the tip $(printf '%s' "$p2" | cut -c1-9) does not" "$out/e3b" || { cat "$out/e3b"; fail "ensure no longer says the tip does not build"; }

# 4. the tip moves to a commit that builds: built and copied into the running server, which is not restarted
p3=$(pcommit three)
"$TS" ensure --safe > "$out/e4s" 2>&1 || { cat "$out/e4s"; fail "ensure --safe failed"; }
[ "$(installed "$out/state/pdlang/version.json")" = "$p1" ] || fail "--safe replaced the installed compiler"
[ "$(runs)" -eq 2 ] || fail "--safe built"
"$TS" ensure > "$out/e4" 2>&1 || { cat "$out/e4"; fail "ensure failed on a new tip"; }
ok "$out/e4" fourth
[ "$(installed "$out/state/pdlang/version.json")" = "$p3" ] || { cat "$out/e4"; fail "the new tip was not installed"; }
[ "$(installed "$out/state/site/spa/dist/pdlang/version.json")" = "$p3" ] || fail "the running server does not serve the new tip"
[ -s "$out/state/site/spa/dist/pdlang/$p3/pdlang.wasm.gz" ] || fail "the new tip's files are not in the served SPA"
[ "$(wc -l < "$out/serve.calls" | tr -d ' ')" -eq 1 ] || fail "the server was restarted for a new pdlang"
[ "$(runs)" -eq 3 ] || fail "expected one more build, got $(runs) runs in all"

# 5. a restart (new HEAD) serves the installed compiler again, with no build
echo two > "$out/wt/f"; git -C "$out/wt" commit -q -am two || fail "commit two"
"$TS" ensure > "$out/e5" 2>&1 || { cat "$out/e5"; fail "ensure after a new commit failed"; }
ok "$out/e5" fifth
[ "$(installed "$out/state/site/spa/dist/pdlang/version.json")" = "$p3" ] || fail "the restarted server lost pdlang"
[ "$(runs)" -eq 3 ] || fail "the restart built again"

echo "56-testserver-pdlang: ok"
