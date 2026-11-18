# Hardware sample: loading patches onto an OWL2 (PH3 operator validation)

This is the one part of the compiler's "valid output" that the loop cannot check itself: that a
compiled `.syx` loads and runs on a real OWL2 device. `test/hw-sample.sh` serves a page over an
HTTPS tunnel with six patches, one per compilation type, each compiled at startup by the real
compiler, so you can load and run each one on a device from its patch page and report what happens.

HTTPS is required because the Load/Run control uses **Web MIDI**, which browsers allow only on a
secure origin.

## What is served

Six published patches, built from the known-good matrix-A fixtures (`compiler/test/fixtures/`, the
same patches `ci/full.d/71-compile-matrix.sh` builds):

| Type | Patch | What it is |
|---|---|---|
| `cpp` | CppTest | A C++ gain patch. |
| `faust` | FaustTest | A FAUST patch; press button A to hear it. |
| `pd` | HeavyPd | A Pure Data patch compiled through Heavy. |
| `gen` | MIDItestMinMax | A gen~ (Max/MSP) patch. |
| `soul` | SineSynth | A SOUL sine synth; send a MIDI note to hear it. |
| `maximilian` | MaxiSine | A Maximilian sine oscillator. |

The patches are published, so you can open every page and use Load/Run and the in-browser preview
without signing in to the app.

## What you do

1. Connect an OWL2 device over USB (OWL2 firmware; the browser needs Web MIDI — use Chrome or Edge;
   grant the MIDI permission prompt).
2. Open the `LINK:` URL the script prints (sign in with Midway when prompted). You land on the
   patch list; the script also prints a direct Device-tab URL for each patch.
3. For each of the six patches:
   - Open the patch page and select the **Device** tab.
   - Click **Connect to Device** and pick the OWL2 when the browser asks.
   - Click **Load** (this loads and runs the patch in RAM; it does not overwrite stored slots).
   - Listen and watch the device: the patch should run. For `faust`, press button A on the device
     (or the on-screen control); for `soul`, play a note on a MIDI keyboard or the on-screen
     keyboard.
   - Optional: the **Emulate** tab plays the web build in the browser (press Play), a quick check
     that the same build is sound before you load it to hardware.

## What to report back

For each patch, in the escalation reply:

- **Loads**: did **Load** complete without an error?
- **Runs**: does the patch run on the device (audio passes / the synth makes sound)?
- **Sound**: brief note on what you heard (and, for `faust`/`soul`, after the button / MIDI note).
- **CPU / memory**: the CPU and memory figures the device/page shows while the patch runs.
- **Errors**: any error shown on the page (the Load dialog, the status line) or on the device.

If a patch fails to load or run on the device, say which and paste any error: that is a real PH3
finding (the build is valid by every other check, so a device failure points at the toolchain or
the sysex).

## Running it again

The Planner serves this page from `main` so it outlives any one session
(`prompts/common.md`, "Operator validation"):

    scripts/operator-page start opl-hw-sample <commit> test/hw-sample.sh

`<commit>` is the commit recorded in the escalation. `operator-page list` shows it;
`operator-page stop opl-hw-sample` stops it. The page checks fail-closed: an anonymous request must
get a Midway redirect (or 401/403) and `tunnel curl` must get the page, or it stops itself.

A worker can smoke-test the serving script without a real tunnel:

    PREVIEW_TUNNEL_CMD=test/tunnel-stub.sh test/hw-sample.sh

which brings the whole stack up and prints a local (HTTP) link instead of a real HTTPS tunnel.
