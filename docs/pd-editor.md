# The Pd editor in the library

The SPA embeds the pd-editor (`@pd-editor/*`) as a page. This describes how it fits in; the vendored packages and
how to update them are in `spa/vendor/pd-editor/README.md`.

## Packaging

The editor packages are vendored as tarballs in `spa/vendor/pd-editor/` (with a `MANIFEST.json`), referenced by `file:`
dependencies in `spa/package.json`. They are built by pd-editor's own pack script and are never edited by hand;
`scripts/update-pd-editor.sh` replaces the set.

## The route

`/patch/:patchSeoName/editor` is a lazy-loaded page (`spa/src/pdEditor/PdEditorPage.js`). It resolves the patch,
opens it through the host adapter (`spa/src/pdEditor/`), which reads and writes files through the patch API
(`docs/api.md`), and renders the editor. Which patches open in it is decided by `spa/src/pdEditor/eligibility.js`: a
patch with a `.pd` main file (`pdlang`, `pd`, `heavy`); any other patch redirects to its patch page.

- Signed-out users get the editor read-only. The owner or an admin can save.
- Save sends the changed files with their ETags; an unedited file keeps its stored bytes.
- Compile is offered for `pdlang` patches and goes through the API's compile proxy.
- The patch page's Source tab shows the editor too.
- "New Pd patch" in My Patches creates one unpublished `pdlang` patch with one file and opens it
  (`spa/src/pdEditor/createNewPdPatch.js`).

## Run mode (sound in the page)

Run compiles the patch in the browser with pdlang's WebAssembly compiler and plays it through an AudioWorklet
(`spa/src/pdEditor/run.js`, `PdEditorPanel.js`). The compiler's files are not part of the SPA build: they are installed
under `DATA_DIR/pdlang/` and served at `/pdlang/` (`/pdlang/version.json`, no-store; `/pdlang/<commit>/pdlang.wasm.gz`
and `pdlang.js`, immutable), by nginx in production (`deploy/nginx/default.conf`) and by `test/preview-frontdoor.js` in
the preview stack. `docs/install.md` ("Installing the in-browser compiler") says how to build and install them. Without them Run says
that the compiler is not installed.

## Seed set and checks

`test/seed/pd-seed.js` stores the eleven tracked `.pd` files as patches (one of type `pdlang`, one with abstractions,
owned by a mock-OIDC user) and `test/seed/check-pd-seed.js` checks that each is served back byte for byte. `test/pd-editor-flow.sh`
(`ci/full.d/82-pd-editor-flow.sh`) runs the editor in a browser against the local stack: open, edit, save, compile,
the Source tab, the navigation guard, Run and New Pd patch. `test/smoke-spa.sh` covers the route and the Source tab
signed out. The `/pdlang/` locations are covered by `ci/quick.d/51-deploy-lint.sh` and `ci/full.d/76-pdlang-serving.sh`.
