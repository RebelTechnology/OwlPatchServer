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
| `seed.js` | Replaces the `patches` collection with the fixture snapshot (or `synthetic.js`) plus the Pd seed, and writes the Pd seed's files to `UPLOAD_PATH`. `--dry-run`, `--synthetic`, `--no-pd`. The dev stack's seed job (`deploy/docker-compose.dev.yml`) runs it, so `ci/quick.d/50-stack.sh` and pd-editor's `bin/owlps-local` get the Pd seed too. |
| `synthetic.js` | The synthetic seed: 10 patches, every compilation type, used when there is no snapshot. |
| `pd-seed.js` | The Pd seed, "the library seed set" of DEL7's round-trip gate (`docs/pd-editor-route.md`, T5): the 11 tracked `.pd` files as 8 published patches whose files are stored files (`UPLOAD_PATH/<id>/<name>`, served by `GET /patch/:id/files/:name` with strong ETags), byte for byte. Owned by Mock User (wp_user_id 42, whom the mock OIDC provider signs in) except two owned by wp_user_id 43 (read-only for Mock User). Fixed ids `…9d0001` to `…9d0008`. |
| `check-pd-seed.js` | `node test/seed/check-pd-seed.js http://127.0.0.1:<port>`: against a seeded stack, each Pd seed patch has its type, owner and `github` list, and each file comes back identical to the tracked file with its sha256 as ETag (304 to `If-None-Match`). Run by `ci/quick.d/50-stack.sh`; `api/test/pd-seed.test.js` checks the same in-process. |

The Pd seed:

| Patch (seoName) | Type | Owner (wp_user_id) | Files (main first) |
|---|---|---|---|
| `Pd_Seed_Flanger` | pd | 42 | `flanger.pd` |
| `Pd_Seed_Hypersaw` | heavy | 42 | `owl_hypersaw.pd` |
| `Pd_Seed_Kick` | heavy | 42 | `Kick.pd` |
| `Pd_Seed_Template` | pd | 42 | `template.pd` |
| `Pd_Seed_KaosSeq` | pd | 42 | `kaos.seq_noarray.pd`, `kaos.adsr.pd`, `kaos.count.pd`, `hv.vline.pd` |
| `Pd_Seed_Delay` | pdlang | 42 | `delay.pd` |
| `Pd_Seed_HeavyTest` | heavy | 43 | `HeavyTest.pd` |
| `Pd_Seed_Drone` | heavy | 43 | `drone.pd` |

Sources: `compiler/test/fixtures/B/<dir>/`, `compiler/test/fixtures/Heavy/` and `test/fixtures/synthetic/sources/`; the seed
job mounts them read-only.

## Browser checks

| Path | What |
|---|---|
| `spa-server.js` | Serves the built SPA (`spa/dist`) under `/patch-library/` (other paths there get `index.html`) with the fixture mock for `/api` and the uploaded sources, and answers WordPress's current-user call as "not logged in". `node test/spa-server.js [--port N] [--port-file F] [--fixtures snapshot\|synthetic\|auto]`; binds `127.0.0.1`, GET and HEAD only. |
| `smoke-spa.sh` | The agent-browser smoke behind `ci/quick.d/30-spa-smoke.sh`, over the synthetic fixtures: latest, popular, an author, a tag and search (tile counts, the counter, the first patch, no private patch), a patch page with every tab, the web audio preview (Play, an audio sample as input, finite non-silent output), the sources (C++, multi-file, Pd and gen drawings, and a Pd file stored by the API, which the Source tab opens in the Pd editor read-only with a link to the full page, and no pd-fileutils drawing; screenshot `test/out/smoke/source-tab-editor.png`), the Pd editor route (the patch page's "Open in editor" goes to `/patch/<seoName>/editor`, which mounts the editor on the stored synthetic Pd patch, read-only and without Save or Compile when signed out), the not-found redirect, the device page, and the Vite dev server against the same mock. Fails on page errors, console errors, missing content and wrong counts; screenshots of failures go to `test/out/smoke/`. |
| `smoke-spa-expect.js` | What the smoke expects, computed from the fixtures the way the SPA filters and sorts. |
| `screenshots.sh` | One screenshot per route into `test/out/screenshots/`: `local-<route>.png` from the built SPA on the synthetic fixtures and, only when the live API answers, `live-<route>.png` from rebeltech.org (GET only, slowly); otherwise it prints `SKIP` for the live half. |
| `smoke-flow.sh` | The integrated end-to-end browser flow behind `ci/full.d/80-spa-flow.sh`: the built SPA driven in a real browser against the **real** API, a throwaway session-named Mongo (`mongo:4.4`, 127.0.0.1) and the mock OIDC provider, all on 127.0.0.1. It signs in with WordPress, creates a patch, uploads a source file, edits (renames) it, stars then unstars it, confirms it in My Patches, signs in separately with Google, deletes the patch and logs out, asserting specific text and tile counts (not just HTTP 200) and failing on page/console errors. Slow (starts Mongo and a browser): full gate only. Writes `logged-in-latest.png` and `my-patches.png` to `test/out/flow/`. Reuses `test/oidc/provider.js` and `test/seed/`. |
| `pd-editor-flow.sh` | The Pd editor route signed in, behind `ci/full.d/82-pd-editor-flow.sh`, wired as `smoke-flow.sh` but seeded with the Pd seed (`seed/pd-seed.js`, files in the API's upload storage). Signed out `/patch/Pd_Seed_Delay/editor` is read-only (only "Sign in to compile"); signed in as Mock User (wp_user_id 42) Save is offered and disabled, a box placed with Ctrl+1 enables it, Save stores the file with exactly that line added (checked against the seed file), and a reload shows the box; the patch page's Source tab shows the same editor, read-only signed out and, signed in, with Save and Compile as site buttons in one row, an edit that survives a change to the About tab and back, a Save that adds exactly that line, and a reload that shows it; another user's patch (Pd Seed HeavyTest) is read-only; after logout the edit shows read-only and an anonymous `PUT` is refused. Slow: full gate only. Screenshots in `test/out/pd-editor-flow/`. |
| `flow-server.js` | The integrated flow's single front door: serves the built SPA (`spa/dist`) at `/` **and** proxies `/api/<path>` to the running API as `/<path>`, from one origin (the SPA's `API_END_POINT` is always `//<host>/api`, so the page and the API must share an origin). `node test/flow-server.js <listen port> <api port> [--dist DIR]`; binds 127.0.0.1; all methods proxy to the API, static serving is GET/HEAD. Unlike `spa-server.js` it does not stub `/api`, and unlike `oidc/site-proxy.js` it also serves the SPA and its index.html fallback. |

The browser runs headless in its own agent-browser session and container, named after
`$OPL_SESSION` (`-smoke`, `-shots`), and is closed on exit.
