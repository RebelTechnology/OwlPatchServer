# test/

## Fixtures (`test/fixtures/`)

A small snapshot of the live site, so most checks run offline.

| Path | What |
|---|---|
| `fetch.js` | Snapshots `https://www.rebeltech.org/api/*` and three live pages. Unauthenticated GET only, one request at a time, at most one per second, retries on 503. Run once and commit the output: `node test/fixtures/fetch.js` (`--api-only`, `--pages-only`). |
| `manifest.json` | One entry per saved response: `request` (path and query as requested), `file`, `status`, `kind`, `fetchedAt`. |
| `api/` | API responses: `patches.json` (the list the SPA fetches, reduced to the selected patches), `patches-by-author-*.json`, `patch-<seoName>.json` (one per selected patch, `/api/patch/?seoName=`), `authors.json`, `tags.json`, `patch-not-found.json`. |
| `live/` | Live page markup for reference: `patches-latest.html`, `patch.html`, `device.html`. |
| `serve.js` | Read-only mock of `/api` (and of uploaded sources, `/wp-content/uploads/patch-files/`) over a manifest: `node test/fixtures/serve.js <port> [snapshot\|synthetic\|auto]`. Binds `127.0.0.1`; GET and HEAD only (405 otherwise); 404 for requests not in the manifest; the SPA's `cachebust` parameter is ignored. `auto` (the default) serves the snapshot when `api/patches.json` exists, the synthetic set otherwise. |
| `synthetic/` | SYNTHETIC fixtures, not live data: made-up patches of every compilation type, with sources and a stand-in web build. See `synthetic/README.md`. |
| `check.js` | The check behind `ci/quick.d/20-fixtures.sh`, over both sets. |

The SPA fetches the whole patch list once and does the latest, most-starred, author and
search filtering and sorting in the browser, so one list covers every view. The live list
holds every patch; the snapshot keeps about 20 chosen to cover each compilation type (cpp,
faust, pd, heavy, gen, soul, maximilian), a multi-file patch, and a patch whose name has
spaces, quotes or non-ASCII characters where one exists. `fetch.js` records the choice in
`manifest.json` under `chosen`.

Source files and builds are not fetched yet.

## Seed (`test/seed/`)

Loads a disposable Mongo (and the API's upload storage) for local stacks; `deploy/README.md`, "Seed", has how to run it.

| File | What |
|---|---|
| `seed.js` | Replaces the `patches` collection with the fixture snapshot (or `synthetic.js`) plus the Pd seed, and writes the Pd seed's files to `UPLOAD_PATH`. `--dry-run`, `--synthetic`, `--no-pd`. The dev stack's seed job runs it, so `ci/quick.d/50-stack.sh` gets the Pd seed too. |
| `pd-seed.js` | The Pd seed: the 11 tracked `.pd` files as 8 published patches whose files are stored files (`UPLOAD_PATH/<id>/<name>`, served with strong ETags), byte for byte. Owned by Mock User (wp_user_id 42, whom the mock OIDC provider signs in) except two owned by wp_user_id 43 (read-only for Mock User). Fixed ids `...9d0001` to `...9d0008`. Types: pd, heavy, one pdlang (`Pd_Seed_Delay`), one multi-file (`Pd_Seed_KaosSeq`). |
| `check-pd-seed.js` | `node test/seed/check-pd-seed.js http://127.0.0.1:<port>`: against a seeded stack, each file comes back identical to the tracked file with its sha256 as ETag. Run by `ci/quick.d/50-stack.sh`; `api/test/pd-seed.test.js` checks the same in-process. |

Other checks added with the Pd editor save/compile support: `compile-proxy/` (`ci/full.d/75-compile-proxy.sh`, the
signed-in compile proxy against a stub service), `nested-files/` (`ci/full.d/77-nested-files.sh`, nested file names
through nginx), `pd-editor-flow.sh` (`ci/full.d/82-pd-editor-flow.sh`, edit, save and reload in the browser) and
`ci/full.d/76-pdlang-serving.sh` (nginx and front door `/pdlang/`).

## Browser checks

| Path | What |
|---|---|
| `spa-server.js` | Serves the built SPA (`spa/dist`) under `/patch-library/` (other paths there get `index.html`) with the fixture mock for `/api` and the uploaded sources, and answers WordPress's current-user call as "not logged in". `node test/spa-server.js [--port N] [--port-file F] [--fixtures snapshot\|synthetic\|auto]`; binds `127.0.0.1`, GET and HEAD only. |
| `smoke-spa.sh` | The agent-browser smoke behind `ci/quick.d/30-spa-smoke.sh`, over the synthetic fixtures: latest, popular, an author, a tag and search (tile counts, the counter, the first patch, no private patch), a patch page with every tab, the web audio preview (Play, an audio sample as input, finite non-silent output), the sources (C++, multi-file, Pd and gen drawings), the not-found redirect, the device page, the Rack page (search, add the two real fixture builds, Play: finite, not silent), and the Vite dev server against the same mock. Fails on page errors, console errors, missing content and wrong counts; screenshots of failures go to `test/out/smoke/`. |
| `rack-browser.sh`, `rack-browser.mjs` | The Rack page in headless Chrome against the preview stack (DEL8; not in a gate tier, it compiles six patches): search, Add two patches on their default device, a device change (the Modular's untested note, the Lich), Play (finite, not silent; one patch's gain at 0 silences the row), the start values (a parameter at its build's own value, owl-gen-patches D207), the link reopened in a fresh page, the MIDI keyboard (D205: its out A patched to SineSynth's USB socket; silent, a key held sounds, let go it fades), the sequencer (D208: its MIDI out patched to SineSynth's USB socket; silent with every gate off, the bass line sounds, its MIDI events counted, silent with the gates off again), the generic device (owl-gen-patches D209: last in the Add menu; CppTest on it, its panel a knob and CV in per parameter of its library details, its audio cables kept; its knob A turned by real key events silences and restores the row, an LFO on its CV in A moves its Gain; the link has `Generic:CppTest`), no page error. Chrome is driven over its DevTools protocol on 127.0.0.1 (no npm packages; Node 22, or 20 with `--experimental-websocket`); the stack is torn down after, also on failure. Results in `build/rack-browser/`. |
| `rack-worklet.mjs` | The node check behind `ci/quick.d/18-rack-worklet.sh`: the vendored rack worklet plays the synthetic set's real web builds (`fixtures/synthetic/make-builds.sh`) through a player -> Gain -> Button -> speaker row, a sequencer's gate out on the Button build's trigger in (a Genius's, then a Witch's, owl-gen-patches D209) presses its button A, both builds on Generic panels (owl-gen-patches D209) answer their knob A, CV in A and gate in A, and the Rack page's catalogue maps their details (its default device never the generic one). |
| `smoke-spa-expect.js` | What the smoke expects, computed from the fixtures the way the SPA filters and sorts. |
| `screenshots.sh` | One screenshot per route into `test/out/screenshots/`: `local-<route>.png` from the built SPA on the synthetic fixtures and, only when the live API answers, `live-<route>.png` from rebeltech.org (GET only, slowly); otherwise it prints `SKIP` for the live half. |
| `smoke-flow.sh` | The integrated end-to-end browser flow behind `ci/full.d/80-spa-flow.sh`: the built SPA driven in a real browser against the **real** API, a throwaway session-named Mongo (`mongo:4.4`, 127.0.0.1) and the mock OIDC provider, all on 127.0.0.1. It signs in with WordPress, creates a patch, uploads a source file, edits (renames) it, stars then unstars it, confirms it in My Patches, signs in separately with Google, deletes the patch and logs out, asserting specific text and tile counts (not just HTTP 200) and failing on page/console errors. Slow (starts Mongo and a browser): full gate only. Writes `logged-in-latest.png` and `my-patches.png` to `test/out/flow/`. Reuses `test/oidc/provider.js` and `test/seed/`. |
| `flow-server.js` | The integrated flow's single front door: serves the built SPA (`spa/dist`) at `/` **and** proxies `/api/<path>` to the running API as `/<path>`, from one origin (the SPA's `API_END_POINT` is always `//<host>/api`, so the page and the API must share an origin). `node test/flow-server.js <listen port> <api port> [--dist DIR]`; binds 127.0.0.1; all methods proxy to the API, static serving is GET/HEAD. Unlike `spa-server.js` it does not stub `/api`, and unlike `oidc/site-proxy.js` it also serves the SPA and its index.html fallback. |

The browser runs headless in its own agent-browser session and container, named after
`$OPL_SESSION` (`-smoke`, `-shots`), and is closed on exit.
