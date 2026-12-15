# Browser support: the Play tab

The Play tab runs the compiled web patch in an AudioWorklet
(`spa/public/audio-worklet/patch-processor.js`, loaded by `spa/src/lib/webAudio.js` with
`audioContext.audioWorklet.addModule`). It replaced a ScriptProcessorNode, which ran on the main
thread and dropped audio when the page was busy. No ScriptProcessorNode is left in `spa/src`; the
unit test `src/lib/webAudio.spec.js` greps for one.

Requirements: `AudioContext` and `AudioWorkletNode` (Chrome and Edge 66, Firefox 76, Safari 14.1),
and a secure context (HTTPS or `localhost`), which `audioWorklet` needs. Without them the Play
button is disabled and the page says the browser does not support the Web Audio API.

## How it works

The page fetches the patch's Emscripten build (`/api/builds/<id>?format=js`) as text and posts it
to the worklet, which evaluates it (the worklet scope has no `fetch`, `importScripts` or DOM).
Parameters, button presses and MIDI go to the worklet as messages; audio input (microphone, sample
file, chosen and played with the mini player left of the meter, the keyboard's Sine and Saw tone) is connected to `instance.inputTarget`, a GainNode feeding
the worklet node. Back come the patch name, parameter names and values, button/LED state, the
patch's message and status, and, for the meter displays, per-channel peak and RMS levels
(`instance.onMeter(cb)`) and 1024-frame blocks of output samples for a scope or frequency graph
(`instance.onScope(cb)`). Meter data is only sent while something is subscribed. The message
protocol is documented at the top of `webAudio.js`. The patch runs with a 128-frame block, the
render quantum (it was 2048 with the ScriptProcessorNode).

## Checked in

| Browser | Version | How | Result |
|---|---|---|---|
| HeadlessChrome (container from `scripts/browser/Dockerfile`) | 158.0.0.0, Linux x86-64 | `ci/quick.d/30-spa-smoke.sh` (`test/smoke-spa.sh`): the synthetic build plays, input sample plays, parameter, button, MIDI and meter data reach the worklet and back, no page errors | passes |
| Vitest with a fake AudioWorklet (the real processor runs in-process) | Node, jsdom | `ci/quick.d/12-spa-unit.sh` | passes |

Not checked: Firefox, Safari, Edge, mobile browsers. Not checked by ear: nothing was listened to,
the checks only see that blocks are processed and that the output is finite and not silent. The
real-browser run uses the hand-written synthetic build
(`test/fixtures/synthetic/builds/synthetic-gain.js`), not an OwlProgram build; the compile matrix
checks real builds only through `compiler/test/webjs.js` (Node, no worklet). A real compiled patch
in the worklet, and the microphone (needs a permission prompt), are still to be checked by hand.
