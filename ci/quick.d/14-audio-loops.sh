#!/bin/sh
# The four synthesised emulator inputs (tools/audio-loops): each file exists, is under 300 kB, decodes
# to finite, non-silent samples and loops without a click; and the render script is deterministic.
set -eu
cd "$(dirname "$0")/../.."
python3 test/check-audio-loops.py spa/public/audio
d="${TMPDIR:-/tmp}/audio-loops-$$"
trap 'rm -rf "$d"' EXIT
python3 tools/audio-loops/render.py "$d" > /dev/null
for f in synth-lead synth-bass electro-beat techno-beat; do
  cmp -s "$d/$f.wav" "spa/public/audio/$f.wav" || { echo "spa/public/audio/$f.wav is not what tools/audio-loops/render.py renders: re-run it"; exit 1; }
done
echo "audio loops ok"
