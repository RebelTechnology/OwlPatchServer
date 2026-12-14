#!/bin/sh
# The composition compiler on the pinned OwlProgram toolchain images: three boxes in series (one a probe that
# records its buffer) built for OWL2, OWL3 and the web, the .syx files and the web build checked, the web build
# run; the web build of the two fx chained against the web builds of each on its own, over a fixed input;
# two boxes of one patch class; and a patch too big for any OWL platform, which must be refused. One container
# at a time, removed after its build. Skips, with a message, only when docker or an image is missing.
# OwlProgram's files go over the images' /owl (the build files and the host-side support a composition needs).
# OwlProgram is the checkout beside this repository, or OWLPROGRAM_DIR. Needs docker and node 20+.
set -u
cd "$(dirname "$0")/../.."
root=$PWD
owl=${OWLPROGRAM_DIR:-$root/../OwlProgram}
. compiler/image.conf

command -v docker >/dev/null 2>&1 || { echo "78-composition-build: SKIPPED, docker not found"; exit 0; }
[ -f "$owl/LibSource/CompositePatch.h" ] || { echo "78-composition-build: no OwlProgram with CompositePatch.h at $owl (set OWLPROGRAM_DIR)" >&2; exit 1; }

# The toolchain image of a platform, as compiler/build.sh tags it.
toolchain() {
  case "$1" in
    OWL2) base=$OWLPROGRAM_IMAGE_OWL2 ;;
    OWL3) base=$OWLPROGRAM_IMAGE_OWL3 ;;
  esac
  if ! docker image inspect "$base" >/dev/null 2>&1; then
    case "$base" in sha256:*) ;; *) docker pull "$base" >&2 || return 1 ;; esac
  fi
  docker image inspect "$base" >/dev/null 2>&1 || return 1
  case "$base" in
    sha256:*) tag="opl-toolchain:$(echo "${base#sha256:}" | cut -c1-12)"; docker tag "$base" "$tag"; echo "$tag" ;;
    *) echo "$base" ;;
  esac
}
img2=$(toolchain OWL2) || { echo "78-composition-build: SKIPPED, the OWL2 toolchain image $OWLPROGRAM_IMAGE_OWL2 is not available"; exit 0; }
img3=$(toolchain OWL3) || { echo "78-composition-build: SKIPPED, the OWL3 toolchain image $OWLPROGRAM_IMAGE_OWL3 is not available"; exit 0; }

out=build/composition-build
rm -rf "$out"
mkdir -p "$out"
fx=composition/test/fixtures
compose() { # compose <out> <descriptor> <box>... -- <options>
  node composition/bin/compose.js build "$@" --image "OWL2=$img2" --image "OWL3=$img3" --owlprogram "$owl"
}
box() { echo "--box $1=$fx/boxes/$2/$2.hpp"; }

echo "== three boxes in series: OWL2, OWL3, web"
compose "$fx/descriptors/clip-probe-lowpass.json" $(box clip SoftClipFx) $(box probe ProbeFx) $(box lowpass OnePoleFx) \
  --out "$out/three" || { echo "the three-box composition did not build"; exit 1; }
for p in OWL2 OWL3; do
  node compiler/test/syx.js "$out/three/build/$p/build/patch.syx" 8192 || exit 1
done
grep -q "^#include \"ProbeFx.hpp\"" "$out/three/src/Composition.hpp" || { echo "the host does not include the probe"; exit 1; }
node "$owl/Tools/webtest.js" "$out/three/build/web/build/web/patch.js" || { echo "the web build does not run"; exit 1; }

echo "== two fx chained against the two on their own (web, fixed input)"
node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
for (const keep of ["clip", "lowpass"]) {
  const e = JSON.parse(JSON.stringify(d));
  e.chain = d.chain.filter((c) => c.id === keep);
  e.assignments = d.assignments.map((a) => ({ control: a.control, targets: a.targets.filter((t) => t.box === keep) })).filter((a) => a.targets.length);
  fs.writeFileSync(process.argv[2] + "/" + keep + ".json", JSON.stringify(e));
}' "$fx/descriptors/clip-lowpass.json" "$out" || exit 1
compose "$out/clip.json" $(box clip SoftClipFx) --out "$out/clip" --target web || { echo "the single clip box did not build"; exit 1; }
compose "$out/lowpass.json" $(box lowpass OnePoleFx) --out "$out/lowpass" --target web || { echo "the single lowpass box did not build"; exit 1; }
compose "$fx/descriptors/clip-lowpass.json" $(box clip SoftClipFx) $(box lowpass OnePoleFx) --out "$out/both" --target web \
  || { echo "the two-box composition did not build"; exit 1; }
node composition/test/web-equal.js "$out/clip/build/web/build/web/patch.js" "$out/lowpass/build/web/build/web/patch.js" \
  "$out/both/build/web/build/web/patch.js" "$out/web-equal" || exit 1

echo "== two boxes of one patch class"
compose "$fx/descriptors/twin-clips.json" $(box first SoftClipFx) $(box second SoftClipFx) --out "$out/twin" \
  || { echo "two boxes of one patch class did not build"; exit 1; }

echo "== a patch that does not fit is refused"
compose "$fx/descriptors/huge.json" $(box huge HugeFx) --out "$out/huge" --target OWL2,OWL3 > "$out/huge.log" 2>&1
status=$?
cat "$out/huge.log"
[ "$status" -ne 0 ] || { echo "a patch with 640 kB of static data was accepted"; exit 1; }
[ "$(grep -c "the patch does not fit: memory region PATCHRAM" "$out/huge.log")" = 2 ] || { echo "the refusal does not say that the patch does not fit, for both platforms"; exit 1; }

left=$(docker ps -a --format '{{.Names}}' | grep -c '^composition-' || true)
[ "$left" = 0 ] || { echo "$left composition containers left"; exit 1; }
echo ok
