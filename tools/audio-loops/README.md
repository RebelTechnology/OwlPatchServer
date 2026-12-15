# audio-loops

Renders the emulator's synthesised audio inputs (Synth Lead, Synth Bass, Electro Beat, Techno Beat)
into `spa/public/audio/`:

    python3 tools/audio-loops/render.py [output-dir]

Python 3 standard library only, no network, deterministic (fixed seeds: the output is byte-identical
on every run). Output is mono 16-bit PCM WAV at 22050 Hz, 165 to 212 kB each. No mp3 encoder is on the
host, so the loops are WAV, which every browser in `docs/browser-support.md` plays. Notes and drum hits
that overrun the loop end wrap to its start, so the loops repeat without a click. Synth Lead and Synth
Bass are clean (low-pass filtered saw/square, no effects); the beats are drums only.

`ci/quick.d/14-audio-loops.sh` checks the committed files (size under 300 kB, finite and non-silent,
no jump at the loop point) and that they match what the script renders. Edit the script, re-run it and
commit the new files. The input list is `spa/src/containers/PatchPreview/audioInputs.js`.
