# Synthetic fixtures (not live data)

Made-up patches in the shapes the live API returns, so the SPA checks run offline while there
is no snapshot of the live API (`../api/`, written by `../fetch.js`), and so they can exercise
what the snapshot does not hold: patch sources and a web build.

Nothing here comes from rebeltech.org. Every patch and author name says "Synthetic" (or
"Synthétique"), and every source file says so in a comment.

| Path | What |
|---|---|
| `make.js` | Writes `api/*.json` and `manifest.json` from the patch table in the script. Run it after changing the table: `node test/fixtures/synthetic/make.js`. |
| `manifest.json` | As `../manifest.json`, marked `"synthetic": true`; entries may carry a `contentType`. |
| `api/` | `/api/patches/` (9 patches, one private), the list per author, `/api/authors/`, `/api/tags/`, one `/api/patch/?seoName=` per patch, and a not-found answer. |
| `sources/` | The patch sources, served at `/wp-content/uploads/patch-files/<patchId>/<file>` as uploaded sources are on the live site, except for a patch marked `stored` in `make.js` (Synthetic Pd Delay): its `github` entries are the API's `/api/patch/<id>/files/<name>`, served with the API's strong ETag (the sha256 of the bytes), and `/api/patch/<id>` answers its detail, so the Pd editor route can open it. Hand-written. |
| `builds/synthetic-gain.js` | A stand-in for an Emscripten web build (`/api/builds/<id>?format=js`): the globals and `WEB_*` functions `spa/src/lib/webAudio.js` calls, producing a test tone. Hand-written. It runs in the AudioWorklet; the checks read blocks processed and the output peak from `window.__owlPatchAudio.stats`. |
| `builds/synthetic-delay.js` | The same kind of stand-in for Synthetic Pd Delay, a second web patch for the A/B compare checks (a 220 Hz tone with a tremolo). Its name sorts after Synthetic Gain, so the checks that take the first web patch still get Synthetic Gain. |

The set covers every compilation type (cpp, faust, pd, heavy, gen, soul, maximilian), a
multi-file patch whose name has quotes and a non-ASCII character, a private patch, an author
without a WordPress ID, stars, downloads, and SysEx, JS and C build flags.

`../serve.js` serves this set when `../api/patches.json` is absent, or always with
`node test/fixtures/serve.js <port> synthetic` (or `OWL_FIXTURES=synthetic`).
