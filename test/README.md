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
