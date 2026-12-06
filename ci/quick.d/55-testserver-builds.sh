#!/bin/sh
# The test server serves every web build it has (issue95), offline: a fixture's build survives the real-data staging
# and load (test/testserver-builds-check.js, on the synthetic migration fixtures laid out as the operator's subset),
# and test/preview/check-builds.js, which test/testserver-serve.sh runs after seeding, passes when every patch with
# a web build answers 200 and fails, naming the patch, when one does not or a seeded fixture has none (a stub API).
# No docker, no network.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "55-testserver-builds: node not found" >&2; exit 1; }
out=build/testserver-builds-check
rm -rf "$out"; mkdir -p "$out" || exit 2
trap 'rm -rf "$out"' EXIT
fail() { echo "55-testserver-builds: $*" >&2; exit 1; }

syn=migrate/fixtures/synthetic
sub="$out/subset"
mkdir -p "$sub/mongo" "$sub/uploads" "$sub/builds" "$sub/build-js" || exit 2
cp "$syn/dump/patches.json" "$sub/mongo/dump.json" || exit 1
printf '7\tSeven\n9\tNine\n11\tEleven\n' > "$sub/users.tsv"
cp -R "$syn/patch-files/." "$sub/uploads/" && cp "$syn/sysex/"*.syx "$sub/builds/" || exit 1
cp "$syn/js/Gain.min.js" "$syn/js/Heavy_Bells.min.js" "$sub/build-js/" || exit 1
test/stage-live-subset.sh "$sub" "$out/staged" > "$out/stage.log" 2>&1 || { cat "$out/stage.log"; fail "staging failed"; }
node test/preview/seed-real.js select "$out/staged" "$out/selected" > "$out/select.log" 2>&1 || { cat "$out/select.log"; fail "select failed"; }
node test/testserver-builds-check.js "$out/selected" "$out/data" || fail "a fixture build did not survive the real-data load"

# check-builds.js against a stub API: patch a has a build that is served, b has one that answers 404, c is a fixture without one
cat > "$out/stub.js" <<'EOS'
const http = require('http');
const broken = process.argv[3];
const server = http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/api/patches') return send(200, { count: 2, result: [ { _id: 'a', seoName: 'A' }, { _id: 'b', seoName: 'B' } ] });
  let m = req.url.match(/^\/api\/patch\/(\w+)$/);
  if (m) return send(200, { result: { jsAvailable: m[1] !== 'c' } });
  m = req.url.match(/^\/api\/builds\/(\w+)\?format=js$/);
  if (m) return m[1] === broken ? send(404, {}) : (res.writeHead(200), res.end('js'));
  send(404, {});
});
server.listen(Number(process.argv[2]), '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
EOS
port=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
printf '%s\n' '[{"id":"a","seoName":"A"}]' > "$out/ok.json"
printf '%s\n' '[{"id":"a","seoName":"A"},{"id":"c","seoName":"C"}]' > "$out/nobuild.json"
node "$out/stub.js" "$port" none & stub=$!
sleep 1
node test/preview/check-builds.js "http://127.0.0.1:$port/api" "$out/ok.json" > "$out/c1.log" 2>&1 || { cat "$out/c1.log"; kill $stub; fail "check-builds failed on an API that serves every build"; }
node test/preview/check-builds.js "http://127.0.0.1:$port/api" "$out/nobuild.json" > "$out/c2.log" 2>&1 && { kill $stub; fail "check-builds passed with a seeded fixture without a web build"; }
grep -q 'C (c)' "$out/c2.log" || { cat "$out/c2.log"; kill $stub; fail "check-builds does not name the fixture without a build"; }
kill $stub; wait $stub 2>/dev/null
node "$out/stub.js" "$port" b & stub=$!
sleep 1
node test/preview/check-builds.js "http://127.0.0.1:$port/api" "$out/ok.json" > "$out/c3.log" 2>&1 && { kill $stub; fail "check-builds passed with a web build answering 404"; }
grep -q 'B (b).*404' "$out/c3.log" || { cat "$out/c3.log"; kill $stub; fail "check-builds does not name the patch answering 404"; }
kill $stub; wait $stub 2>/dev/null
echo "ok: check-builds passes when every web build is served and names the patch that is not"
echo "55-testserver-builds: ok"
