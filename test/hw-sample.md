# Hardware sample: loading patches onto an OWL2

This is the one part of the compiler's "valid output" that an automated check cannot verify itself:
that a compiled `.syx` loads and runs on a real OWL2 device. `test/hw-sample.sh` serves a page with
six patches, one per compilation type, each compiled at startup by the real compiler, so you can
load and run each one on a device from its patch page and see what happens.

The Load/Run control uses **Web MIDI**, which browsers allow only on a secure (HTTPS) origin, so the
page must be served over HTTPS (or a local HTTP link for a quick smoke test, see below).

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
without signing in.

## What you do

1. Connect an OWL2 device over USB (OWL2 firmware; the browser needs Web MIDI — use Chrome or Edge;
   grant the MIDI permission prompt).
2. Open the `LINK:` URL the script prints. You land on the patch list; the script also prints a
   direct Device-tab URL for each patch.
3. For each of the six patches:
   - Open the patch page and select the **Play** tab.
   - Click **Connect to Device** and pick the OWL2 when the browser asks.
   - Click **Load** (this loads and runs the patch in RAM; it does not overwrite stored slots).
   - Listen and watch the device: the patch should run. For `faust`, press button A on the device
     (or the on-screen control); for `soul`, play a note on a MIDI keyboard or the on-screen
     keyboard.
   - Optional: the **Play** tab plays the web build in the browser (press Enable sound), a quick check
     that the same build is sound before you load it to hardware.

## What to record

For each patch:

- **Loads**: did **Load** complete without an error?
- **Runs**: does the patch run on the device (audio passes / the synth makes sound)?
- **Sound**: brief note on what you heard (and, for `faust`/`soul`, after the button / MIDI note).
- **CPU / memory**: the CPU and memory figures the device/page shows while the patch runs.
- **Errors**: any error shown on the page (the Load dialog, the status line) or on the device.

If a patch fails to load or run on the device, note which and any error shown: that is a real
finding (the build is valid by every other check, so a device failure points at the toolchain or
the sysex).

## Running it

```sh
test/hw-sample.sh
```

brings the whole stack up and serves the page. For a quick local smoke test without an HTTPS
front end:

```sh
PREVIEW_TUNNEL_CMD=test/tunnel-stub.sh test/hw-sample.sh
```

which prints a local (HTTP) link instead of a real HTTPS tunnel. Note: Web MIDI needs a secure
origin, so the device Load/Run control works only over HTTPS; the local HTTP link is for checking
that the stack and pages come up.
