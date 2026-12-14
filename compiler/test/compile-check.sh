#!/bin/sh
# The compiler's gate check (ci/quick.d/70-compile-cpp.sh): the unit tests, then one real C++
# compile through the HTTP service in the compiler image, on the pinned OwlProgram toolchain:
#   - compiler/test/fixtures/Gain (two files) must give success:true, a well-formed OWL sysex
#     (syx.js) and a web build that runs and passes audio (webjs.js);
#   - the same patch with a syntax error must give HTTP 200, success:false and the compiler's error;
#   - a composition (two C++ fx in series, composition/test/fixtures) must build to a well-formed .syx and a
#     web build that runs, and one with a Pd box must give success:false with the reason.
# The container has no network: the requests go through `docker exec` (post.js), so no port is
# published at all. One container, named after $OPL_SESSION, removed on exit, also on failure.
# Needs docker and node 20+. Run from anywhere.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "node not found"; exit 1; }

out=build/compiler-check
name="${OPL_SESSION:-local}-compiler"
mkdir -p "$out" || exit 2
rm -f "$out"/*.json "$out"/*.out "$out"/patch.* "$out"/comp.syx "$out"/comp.js

teardown() {
  docker rm -f "$name" >/dev/null 2>&1
}
trap 'teardown' EXIT
trap 'exit 130' INT TERM

echo "== unit tests"
if ! node --test compiler/test/unit.test.js > "$out/unit.log" 2>&1; then
  grep -E "not ok|Error|expected|actual" "$out/unit.log" | head -n 40
  echo "compiler unit tests failed (log $out/unit.log)"; exit 1
fi
grep -E "^. (tests|pass|fail) " "$out/unit.log"

echo "== image"
platform=${OPL_PLATFORM:-OWL2}
image=$(compiler/build.sh "$platform" 2> "$out/build.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$out/build.log"; echo "compiler image build failed"; exit 1; }
echo "$image on $(sed -n "s/^OWLPROGRAM_IMAGE_$platform=//p" compiler/image.conf)"

echo "== requests"
node -e '
const fs = require("fs");
const dir = "compiler/test/fixtures/Gain/";
const file = (n, s) => ({ name: n, content: Buffer.from(s === undefined ? fs.readFileSync(dir + n) : s).toString("base64") });
const base = { name: "Gain", compilationType: "cpp", inputs: 2, outputs: 2,
  parameters: [{ id: 0, name: "Gain", io: "input", type: "float" }] };
const ok = Object.assign({}, base, { files: [file("GainPatch.hpp"), file("GainCurve.h")] });
const broken = Object.assign({}, base, { files: [
  file("GainPatch.hpp", fs.readFileSync(dir + "GainPatch.hpp", "utf8").replace("public:", "public: int x = ;")),
  file("GainCurve.h") ] });
fs.writeFileSync(process.argv[1] + "/ok.json", JSON.stringify(ok));
fs.writeFileSync(process.argv[1] + "/broken.json", JSON.stringify(broken));
' "$out" || exit 1
fx=composition/test/fixtures
node compiler/test/composition-request.js $fx/descriptors/clip-lowpass.json "$out/comp.json" \
  --box clip=$fx/boxes/SoftClipFx/SoftClipFx.hpp --box lowpass=$fx/boxes/OnePoleFx/OnePoleFx.hpp || exit 1
node -e '
const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[1] + "/comp.json", "utf8"));
r.descriptor.chain[1].language = "pd";
fs.writeFileSync(process.argv[1] + "/comp-pd.json", JSON.stringify(r));' "$out" || exit 1

echo "== start $name"
docker rm -f "$name" >/dev/null 2>&1
docker run -d --init --name "$name" --network none \
  --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
  -v "$PWD/compiler/test:/check:ro" -v "$PWD/$out:/req:ro" \
  "$image" > /dev/null || { echo "could not start the compiler container"; exit 1; }
if ! docker exec "$name" node /check/post.js health > "$out/health.out" 2>&1; then
  cat "$out/health.out"; docker logs "$name" 2>&1 | tail -n 20; echo "the compiler did not start"; exit 1
fi
cat "$out/health.out"
user=$(docker exec "$name" id -u)
[ "$user" != 0 ] || { echo "the compiler runs as root"; exit 1; }

compile() { # $1: request name
  start=$(date +%s)
  docker exec "$name" node /check/post.js compile "/req/$1.json" > "$out/$1.out" 2> "$out/$1.err" \
    || { cat "$out/$1.err"; echo "POST /compile ($1) failed"; exit 1; }
  echo "$1: $(head -n 1 "$out/$1.out") in $(( $(date +%s) - start ))s"
}

echo "== compile Gain"
compile ok
node -e '
const fs = require("fs");
const [file, dir] = process.argv.slice(1);
const lines = fs.readFileSync(file, "utf8").split("\n");
if (lines[0] !== "HTTP 200") { console.error(lines.join("\n").slice(0, 2000)); process.exit(1); }
const r = JSON.parse(lines.slice(1).join("\n"));
if (r.success !== true) { console.error(r.message + "\n" + r.stdout + r.stderr); process.exit(1); }
for (const k of ["sysex", "web"]) {
  if (!r.outputs[k]) { console.error("no " + k + " output"); process.exit(1); }
  fs.writeFileSync(dir + "/" + r.outputs[k].name, Buffer.from(r.outputs[k].content, "base64"));
}
console.log(r.message + " " + r.outputs.sysex.name + " " + r.outputs.sysex.size + " bytes, " +
  r.outputs.web.name + " " + r.outputs.web.size + " bytes, " + r.durationMs + " ms");
' "$out/ok.out" "$out" || { echo "the Gain compile did not succeed"; exit 1; }
node compiler/test/syx.js "$out/patch.syx" 1024 || exit 1
node compiler/test/webjs.js "$out/patch.min.js" Gain Gain || exit 1

echo "== compile a syntax error"
compile broken
node -e '
const fs = require("fs");
const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
if (lines[0] !== "HTTP 200") { console.error("expected HTTP 200, got " + lines[0]); process.exit(1); }
const r = JSON.parse(lines.slice(1).join("\n"));
const bad = [];
if (r.success !== false) bad.push("success is not false");
if (!/GainPatch\.hpp:\d+:\d+: error/.test(r.stderr)) bad.push("stderr does not show the compiler error");
if (Object.keys(r.outputs).length) bad.push("outputs for a failed compile");
if (bad.length) { console.error(bad.join("; ") + "\n" + r.stderr); process.exit(1); }
console.log("success:false, " + r.stderr.split("\n").find(l => / error/.test(l)).trim());
' "$out/broken.out" || { echo "the syntax error was not reported as a failed compile"; exit 1; }

echo "== compile a composition"
compile comp
node -e '
const fs = require("fs");
const [file, dir] = process.argv.slice(1);
const lines = fs.readFileSync(file, "utf8").split("\n");
if (lines[0] !== "HTTP 200") { console.error(lines.join("\n").slice(0, 2000)); process.exit(1); }
const r = JSON.parse(lines.slice(1).join("\n"));
if (r.success !== true) { console.error(r.message + "\n" + r.stdout + r.stderr); process.exit(1); }
fs.writeFileSync(dir + "/comp.syx", Buffer.from(r.outputs.sysex.content, "base64"));
fs.writeFileSync(dir + "/comp.js", Buffer.from(r.outputs.web.content, "base64"));
console.log(r.message + " " + r.stdout.trim().split("\n").slice(-2).join("; "));
' "$out/comp.out" "$out" || { echo "the composition did not build"; exit 1; }
node compiler/test/syx.js "$out/comp.syx" 1024 || exit 1
node compiler/test/webjs.js "$out/comp.js" Composition || exit 1

echo "== compile a composition with a Pd box"
compile comp-pd
node -e '
const fs = require("fs");
const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
const r = JSON.parse(lines.slice(1).join("\n"));
if (lines[0] !== "HTTP 200" || r.success !== false || !/language "pd" is not supported in a composition/.test(r.stderr) || Object.keys(r.outputs).length) {
  console.error(lines[0] + " " + (r.stderr || r.message)); process.exit(1);
}
console.log("success:false, " + r.stderr.split("\n").find(l => /not supported/.test(l)).trim());
' "$out/comp-pd.out" || { echo "the Pd box was not refused with its reason"; exit 1; }

echo "== job directories removed"
# .cache/rosetta is Docker Desktop's x86 emulation on an arm64 Mac (HOME is /jobs), not a job.
left=$(docker exec "$name" sh -c 'find /jobs -mindepth 1 -maxdepth 1 ! -name .cache; find /jobs/.cache -mindepth 1 -maxdepth 1 ! -name rosetta 2>/dev/null' | wc -l | tr -d ' ')
[ "$left" = 0 ] || { echo "$left job directories left in /jobs:"; docker exec "$name" sh -c 'ls -laR /jobs | head -40'; exit 1; }
echo ok
