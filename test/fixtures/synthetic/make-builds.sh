#!/bin/sh
# Writes the synthetic set's real web builds (builds/rack-*.min.js) for the Rack page's checks
# (owl-gen-patches docs/rack-library.md D193): each sources/SyntheticRack*Patch.hpp compiled by this
# repository's compiler, on the pinned OwlProgram image, as the library builds a patch (OwlProgram's
# `make web`: asm.js). The compiler runs as in compiler/test/compile-check.sh: one container, no network,
# requests through `docker exec`, removed on exit. Run it after changing a source or the pinned image, then
# `node test/fixtures/synthetic/make.js`; the builds are committed, so the checks need no compiler.
#
#   test/fixtures/synthetic/make-builds.sh
set -u
cd "$(dirname "$0")/../../.." || exit 2
command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }
here=test/fixtures/synthetic
out=build/rack-builds
name="${OPL_SESSION:-local}-rack-builds"
mkdir -p "$out" || exit 2
rm -f "$out"/*

trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT
trap 'exit 130' INT TERM

image=$(compiler/build.sh 2> "$out/build.log" | tail -n 1)
[ -n "$image" ] || { tail -n 30 "$out/build.log"; echo "compiler image build failed"; exit 1; }

# name (the patch's web name), main source, build file
for spec in "SyntheticRackGain SyntheticRackGainPatch.hpp rack-gain.min.js" \
            "SyntheticRackButton SyntheticRackButtonPatch.hpp rack-button.min.js"; do
  set -- $spec
  node -e '
const fs = require("fs");
const [name, file, src, dest] = process.argv.slice(1);
const req = { name, compilationType: "cpp", inputs: 2, outputs: 2, parameters: [],
  files: [{ name: file, content: fs.readFileSync(src + "/" + file).toString("base64") }] };
fs.writeFileSync(dest, JSON.stringify(req));
' "$1" "$2" "$here/sources" "$out/$1.json" || exit 1
done

docker rm -f "$name" >/dev/null 2>&1
docker run -d --init --name "$name" --network none \
  --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 512 \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
  -v "$PWD/compiler/test:/check:ro" -v "$PWD/$out:/req:ro" \
  "$image" > /dev/null || { echo "could not start the compiler container"; exit 1; }
docker exec "$name" node /check/post.js health > "$out/health.out" 2>&1 || { cat "$out/health.out"; echo "the compiler did not start"; exit 1; }

for spec in "SyntheticRackGain rack-gain.min.js" "SyntheticRackButton rack-button.min.js"; do
  set -- $spec
  docker exec "$name" node /check/post.js compile "/req/$1.json" > "$out/$1.out" 2> "$out/$1.err" \
    || { cat "$out/$1.err"; echo "POST /compile ($1) failed"; exit 1; }
  node -e '
const fs = require("fs");
const [file, dest] = process.argv.slice(1);
const lines = fs.readFileSync(file, "utf8").split("\n");
if (lines[0] !== "HTTP 200") { console.error(lines.join("\n").slice(0, 2000)); process.exit(1); }
const r = JSON.parse(lines.slice(1).join("\n"));
if (r.success !== true || !r.outputs.web) { console.error(r.message + "\n" + r.stdout + r.stderr); process.exit(1); }
fs.writeFileSync(dest, Buffer.from(r.outputs.web.content, "base64"));
console.log(dest + ": " + r.outputs.web.size + " bytes");
' "$out/$1.out" "$here/builds/$2" || { echo "$1 did not compile"; exit 1; }
done
echo "image: $(sed -n 's/^OWLPROGRAM_IMAGE=//p' compiler/image.conf)"
