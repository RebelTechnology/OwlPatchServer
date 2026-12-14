#!/bin/sh
# The composition compiler on the pinned OwlProgram toolchain images: three boxes in series (one a probe that
# records its buffer) built for OWL2, OWL3 and the web, the .syx files and the web build checked, the web build
# run; the web build of the two fx chained against the web builds of each on its own, over a fixed input;
# two boxes of one patch class; Faust boxes (a Faust box beside a C++ box, two different Faust dsp files, two boxes
# of one dsp file) built for OWL2, OWL3 and the web, run in the web build and natively on the host against the
# same arithmetic; a language that cannot be composed, which must be refused; and a patch too big for any OWL
# platform, which must be refused. One container at a time, removed after its build. Skips, with a message,
# only when docker or an image is missing.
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
fbox() { echo "--box $1=$fx/boxes/$2/$2.dsp"; }

# The descriptor with only the box <id> in its chain, and the assignments that drive it: <descriptor> <id> <out.json>
single() {
  node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const keep = process.argv[2];
d.chain = d.chain.filter((c) => c.id === keep);
d.assignments = d.assignments.map((a) => ({ control: a.control, targets: a.targets.filter((t) => t.box === keep) })).filter((a) => a.targets.length);
fs.writeFileSync(process.argv[3], JSON.stringify(d));' "$1" "$2" "$3"
}

# Runs the web build of two boxes chained in one composition against the web builds of each on its own, over a
# fixed input: <name> <descriptor> <first id> <first --box> <second id> <second --box>
web_equal() {
  name=$1; descriptor=$2; id1=$3; box1=$4; id2=$5; box2=$6
  single "$descriptor" "$id1" "$out/$name-$id1.json" || return 1
  single "$descriptor" "$id2" "$out/$name-$id2.json" || return 1
  compose "$out/$name-$id1.json" $box1 --out "$out/$name-$id1" --target web || { echo "$name: the single $id1 box did not build"; return 1; }
  compose "$out/$name-$id2.json" $box2 --out "$out/$name-$id2" --target web || { echo "$name: the single $id2 box did not build"; return 1; }
  compose "$descriptor" $box1 $box2 --out "$out/$name-both" --target web || { echo "$name: the two-box composition did not build"; return 1; }
  node composition/test/web-equal.js "$out/$name-$id1/build/web/build/web/patch.js" "$out/$name-$id2/build/web/build/web/patch.js" \
    "$out/$name-both/build/web/build/web/patch.js" "$out/$name-web-equal"
}

echo "== three boxes in series: OWL2, OWL3, web"
compose "$fx/descriptors/clip-probe-lowpass.json" $(box clip SoftClipFx) $(box probe ProbeFx) $(box lowpass OnePoleFx) \
  --out "$out/three" || { echo "the three-box composition did not build"; exit 1; }
for p in OWL2 OWL3; do
  node compiler/test/syx.js "$out/three/build/$p/build/patch.syx" 8192 || exit 1
done
grep -q "^#include \"ProbeFx.hpp\"" "$out/three/src/Composition.hpp" || { echo "the host does not include the probe"; exit 1; }
node "$owl/Tools/webtest.js" "$out/three/build/web/build/web/patch.js" || { echo "the web build does not run"; exit 1; }

echo "== two fx chained against the two on their own (web, fixed input)"
web_equal clip-lowpass "$fx/descriptors/clip-lowpass.json" clip "$(box clip SoftClipFx)" lowpass "$(box lowpass OnePoleFx)" || exit 1

echo "== two boxes of one patch class"
compose "$fx/descriptors/twin-clips.json" $(box first SoftClipFx) $(box second SoftClipFx) --out "$out/twin" \
  || { echo "two boxes of one patch class did not build"; exit 1; }

echo "== a Faust box beside a C++ box: OWL2, OWL3, web, and the same arithmetic"
compose "$fx/descriptors/clip-faustgain.json" $(box clip SoftClipFx) $(fbox gain FaustGain) --out "$out/mixed" \
  || { echo "the composition of a C++ box and a Faust box did not build"; exit 1; }
for p in OWL2 OWL3; do
  node compiler/test/syx.js "$out/mixed/build/$p/build/patch.syx" 8192 || exit 1
done
grep -q "^#include \"FaustGainFaustPatch.hpp\"" "$out/mixed/src/Composition.hpp" || { echo "the host does not include the Faust box"; exit 1; }
node "$owl/Tools/webtest.js" "$out/mixed/build/web/build/web/patch.js" || { echo "the web build of the mixed composition does not run"; exit 1; }
web_equal mixed "$fx/descriptors/clip-faustgain.json" clip "$(box clip SoftClipFx)" gain "$(fbox gain FaustGain)" || exit 1

echo "== two Faust boxes of different dsp files: OWL2, OWL3, web"
compose "$fx/descriptors/faust-pair.json" $(fbox gain FaustGain) $(fbox level FaustLevel) --out "$out/pair" \
  || { echo "the composition of two different Faust boxes did not build"; exit 1; }
for p in OWL2 OWL3; do
  node compiler/test/syx.js "$out/pair/build/$p/build/patch.syx" 8192 || exit 1
done
node "$owl/Tools/webtest.js" "$out/pair/build/web/build/web/patch.js" || { echo "the web build of two Faust boxes does not run"; exit 1; }
web_equal pair "$fx/descriptors/faust-pair.json" gain "$(fbox gain FaustGain)" level "$(fbox level FaustLevel)" || exit 1

echo "== two boxes of one Faust dsp file: OWL2, OWL3, web"
compose "$fx/descriptors/faust-twin.json" $(fbox first FaustGain) $(fbox second FaustGain) --out "$out/faust-twin" \
  || { echo "the composition of two boxes of one Faust dsp file did not build"; exit 1; }
for p in OWL2 OWL3; do
  node compiler/test/syx.js "$out/faust-twin/build/$p/build/patch.syx" 8192 || exit 1
done
[ "$(grep -c "class FaustGainFaustPatch : public Patch" "$out/faust-twin/src/FaustGainFaustPatch.hpp")" = 1 ] || { echo "the Faust class is not defined once"; exit 1; }
web_equal faust-twin "$fx/descriptors/faust-twin.json" first "$(fbox first FaustGain)" second "$(fbox second FaustGain)" || exit 1

echo "== the Faust compositions on the host, against the same arithmetic"
OWLPROGRAM_DIR="$owl" node composition/test/faust-native.js "$img2" "$out/faust-native" || { echo "the host-side Faust run failed"; exit 1; }

echo "== a language that cannot be composed is refused, with the reason"
node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
d.chain[1].language = "pd";
fs.writeFileSync(process.argv[2], JSON.stringify(d));' "$fx/descriptors/clip-lowpass.json" "$out/pd.json" || exit 1
compose "$out/pd.json" $(box clip SoftClipFx) $(box lowpass OnePoleFx) --out "$out/pd" > "$out/pd.log" 2>&1
status=$?
cat "$out/pd.log"
[ "$status" -ne 0 ] || { echo "a Pd box was accepted"; exit 1; }
grep -q 'language "pd" is not supported in a composition: the Heavy export' "$out/pd.log" || { echo "the refusal does not say why Pd cannot be composed"; exit 1; }
[ ! -e "$out/pd/build" ] || { echo "a refused composition was built"; exit 1; }

echo "== a patch that does not fit is refused"
compose "$fx/descriptors/huge.json" $(box huge HugeFx) --out "$out/huge" --target OWL2,OWL3 > "$out/huge.log" 2>&1
status=$?
cat "$out/huge.log"
[ "$status" -ne 0 ] || { echo "a patch with 640 kB of static data was accepted"; exit 1; }
[ "$(grep -c "the patch does not fit: memory region PATCHRAM" "$out/huge.log")" = 2 ] || { echo "the refusal does not say that the patch does not fit, for both platforms"; exit 1; }

left=$(docker ps -a --format '{{.Names}}' | grep -c '^composition-' || true)
[ "$left" = 0 ] || { echo "$left composition containers left"; exit 1; }
echo ok
