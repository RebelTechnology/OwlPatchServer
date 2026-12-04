# pd-editor route (design note)

How the pd-editor (the loop's `feature/pd-editor` work) becomes a page of this
SPA: React versions, packaging, the route, the checks and a task split. This is
DEL7 (integrated editor, M2), backlog B21. It is a design note: no SPA or API
code changes with it. The API side is in
[pd-editor-integration.md](pd-editor-integration.md) (what the editor needs
from the API) and [api.md](api.md) (the contract).

Measured on 2026-11-30 against OwlPatchServer `6d59d3a` and pd-editor
`979893f`, in the pinned containers (D21, D24). Probe commands and results are
in the appendix; the logs are in the loop's evidence directory
`.10km/evidence/cycle8-worker4-afjp16ii/`. Nothing here touched production (C3).

## Summary of recommendations

| Question | Recommendation |
|---|---|
| React | Widen the editor's peer range to `^18.3.0 \|\| ^19.0.0` and keep the SPA on React 18 now. Upgrading the SPA to 19 is independent, passed every probe, and can follow as its own task. Do not mount a second React root. |
| Packaging | Vendor `pnpm pack` tarballs of six `@pd-editor/*` packages in `spa/vendor/pd-editor/`, referenced by `file:` dependencies plus npm `overrides`. A pd-editor script builds them from a git tag. |
| Route | `/patch/:patchSeoName/editor`, a lazy-loaded page, opened from a button on the patch page for every Pd patch. Signed-out users get it read-only. Device builds stay on the patch page. |
| Gates | Round-trip and end-to-end checks live in pd-editor (they need its launcher and host package); the SPA build, unit and route smoke live in OwlPatchServer's gate. A seed of Pd files is missing and is the first thing to add. |
| Escalation | None needed. Two candidates are listed in section 6. |

## 1. React 18 against React 19

The SPA depends on `react` and `react-dom` `^18.3.1` (`spa/package.json`; its
`README.md` still says React 15). `@pd-editor/editor` has the peer range
`^19.0.0` and is developed against 19.3.1.

### Measured

| Probe | Result |
|---|---|
| SPA on React 18.3.1, `npm ci`, `npm run build`, `npm test` | builds; 46 unit tests pass; `index-*.js` 1,141.54 kB (341.67 kB gzip) |
| SPA with `react@19 react-dom@19` (19.3.1), no source change | installs; builds; 46 unit tests pass; `index-*.js` 1,220.91 kB (364.38 kB gzip): +79.4 kB, +22.7 kB gzip |
| OwlPatchServer `ci/gate.sh quick` on that React 19 copy | all 15 checks `ok`, including `30-spa-smoke` (every route and tab, web audio preview) and `31-visual` (all 5 views match the baseline, at most 5 of 72000 pixels differ) |
| Editor with `react`, `react-dom` 18.3.1 and `@types/react(-dom)` 18.3, no source change | `tsc` typecheck passes; Vitest 62 of 62; Playwright 56 of 56 (including axe, keyboard, widgets); drag at 500 objects 60.0 fps, 0.25 ms per pointermove (60.0 fps and 0.23 ms on React 19) |
| Same editor suite on React 19 (as committed) | Vitest 62 of 62; Playwright 56 of 56; 60.0 fps |
| Minimal `createRoot` bundle, production, minified | React 18: 190.6 kB (50.1 kB gzip); React 19: 297.0 kB (75.4 kB gzip) |

The react-redux 9.3.1, react-router-dom 6.30.6, react-modal 3.16.3, react-ace
15 and @testing-library/react 16.3.3 versions in the lockfile already accept
React 19 as a peer. npm printed peer warnings while resolving, and the
resulting tree is a single React 19.3.1.

### What the SPA's code would still need for 19

A scan of `spa/src` for APIs React 19 removed or changed:

- `defaultProps` on a function component is ignored by 19. One case:
  `AddParameterButton` (`text` default `'add'`, default `onClick`). The other 17
  `defaultProps` are on class components and keep working.
- `UNSAFE_componentWillMount`, `UNSAFE_componentWillReceiveProps` and
  `UNSAFE_componentWillUpdate` (9 uses) still work in 19.
- No `ReactDOM.render`, `findDOMNode`, string refs, legacy context or
  `react-dom/test-utils`.
- `propTypes` (26 uses) are ignored silently in 19; they are documentation only.

The browser smoke and visual checks did not notice the `defaultProps` change,
which means no check covers it. An upgrade task should fix it and add a unit
test.

### Options

1. **Upgrade the SPA to 19.** Works with no source change in the probes. Cost:
   the bundle grows by 22.7 kB gzip on every page; one component to fix; it
   widens the diff of an integration change (D14 asks for small changes).
   Benefit: the editor's declared peer stays as is.
2. **Widen the editor's peer range to `^18.3.0 || ^19.0.0`.** The editor and
   its whole Playwright suite pass on 18 with no source change; no new bundle
   weight for the SPA; the standalone app (DEL5) keeps 19. Cost: pd-editor must
   keep both majors working, which needs a check (task T1).
3. **Mount the editor in its own React 19 root.** Costs 75.4 kB gzip (297 kB
   raw) for a second React, which the SPA would load with the editor chunk. The
   editor's `react` import would have to resolve to a different package than
   the SPA's `react`, which npm's flat `node_modules` does not give without an
   alias or a nested install. It breaks D12's peer-dependency rule (one React,
   owned by the host). The host adapter has no React, so nothing needs to cross
   roots, but the cost is for no benefit that option 2 does not also give.

### Recommendation

Option 2 now. The editor is the new code and the one whose range is ours to
set; the probe shows it needs no change to run on 18. Do option 1 later, as a
separate SPA task (T9), because the probes show it is safe and small. The two
do not depend on each other: after both, the SPA is on 19 and the peer range
still allows 18 for any other host.

Keeping the editor testable on both majors is the open design point in T1. The
pitfall to avoid: if the editor's `devDependencies` are set to 18 while
`app-standalone` stays on 19 in the same pnpm workspace, the editor's sources
resolve `react` from the editor's own `node_modules` when the standalone app
bundles them, which can put two Reacts in the standalone bundle. A check that
installs React 18 into a scratch copy (as the probe did) avoids that.

## 2. Packaging (D13)

D13: OwlPatchServer consumes the editor as a versioned package (git tag or
tarball), never a copied folder, and pins a frozen host interface (host 1.0.0,
D25).

### What the packages are today

All `@pd-editor/*` packages are `private: true`, and their `exports` point at
TypeScript sources (`./src/index.ts`; the editor also exports
`./editor.css`). There is no build step and no registry. Their workspace
dependencies are `workspace:*`; `pnpm pack` rewrites these to the exact
versions. The SPA is plain JS with `npm` and a `package-lock.json`.

The closure the SPA needs, with current versions:

| Package | Version | Depends on |
|---|---|---|
| `@pd-editor/model` | 0.1.0 | none |
| `@pd-editor/editor-core` | 0.1.0 | model |
| `@pd-editor/editor` | 0.1.0 | editor-core, model; peers react, react-dom |
| `@pd-editor/host` | 1.0.0 | model |
| `@pd-editor/compiler-client` | 0.1.0 | host |
| `@pd-editor/host-owlps` | 0.1.0 | host 1.0.0, compiler-client |

`run-bridge` and `runtime` are not needed for the library page's first
version: running the patch in the page (Run mode with sound) is not in DEL7's
gates. If it is wanted later, they add two more tarballs.

### Options

- **A git dependency on the pd-editor repository (a tag).** npm cannot install
  a subdirectory of a monorepo, the packages are not built, and `workspace:`
  versions do not resolve. Not workable without a publish step.
- **A registry.** There is none we may publish to (C3: nothing public).
- **Tarballs from `pnpm pack`, vendored in this repo (recommended).** Probed:
  six tarballs, 216 kB with the current contents. Added to `spa/package.json`
  as `file:` dependencies for the two top packages and `overrides` for the
  other four, `npm install` resolves them (single `@pd-editor/model@0.1.0`
  deduped), and `vite build` consumes the TypeScript sources with the SPA's
  unchanged `vite.config.js`: 462 modules, build succeeds, and the editor
  mounted in Chromium with no page error (screenshot in the evidence
  directory). Lockfile integrity hashes pin the bytes, so the gate stays
  offline and reproducible, and a version bump is a visible diff.

### Recommendation

Vendor the tarballs in `spa/vendor/pd-editor/` and commit them.

- A script in pd-editor (`scripts/pack-for-owlps.sh`, run in the D21
  container) builds the six tarballs from a clean checkout and writes
  `MANIFEST.json` (package, version, sha256, pd-editor commit). OwlPatchServer
  gets the files by a normal commit; its README says "never edit".
- Each packed package gets `"files": ["src", "README.md"]`. Without it the
  tarballs carry tests, demo patches and `tsconfig.json`. By tarring `src`,
  `README.md` and `package.json` only, the six packages are 136 kB.
- The pins in `spa/package.json` are exact:
  `"@pd-editor/editor": "file:vendor/pd-editor/pd-editor-editor-0.1.0.tgz"` and
  likewise `host-owlps`; `overrides` for `model`, `editor-core`, `host`,
  `compiler-client`.
- Version numbers: tag pd-editor's `feature/pd-editor` at the packed commit
  with `owlps-pack-<n>` (no tags exist yet) and keep the package versions as
  the contract: editor 0.1.0, editor-core 0.1.0, model 0.1.0,
  compiler-client 0.1.0, host-owlps 0.1.0 and **host 1.0.0**, which never
  changes except by a minor version (D25). Current pin: `owlps-pack-3`, editor
  0.1.3, compiler-client 0.1.1 and host-owlps 0.1.1, the other three as above. A change to a package's content
  bumps that package's version (and the Curator tags again), so a tarball's
  file name always shows what it holds. The first cross-repo task (T3) pins
  the set above; later tasks pin the set their pd-editor task produced.
- The SPA bundle takes the editor from a lazy chunk (see section 3), so the
  weight is not paid on other pages. Measured with the editor imported
  eagerly: +108.9 kB raw (+37.3 kB gzip) of JavaScript, +14.9 kB (+3.2 kB
  gzip) of CSS, and an 8.4 kB lazy chunk for the online compiler client.

### A CSS finding

In the probe screenshot the editor's tab reads `MAIN.PD` and the toolbar font
differs from the editor's own demo: the site's global styles (`index.html`
loads the Shopkeeper theme) reach into the `.pde-editor` subtree. D12 says the
editor scopes its CSS; the other direction, not inheriting the host page's
element rules (`text-transform`, fonts, `button` styles), needs to be tested
inside the SPA. This is task T8.

## 3. The route

### Where it lives

`spa/src/routes.js` has `patch/:patchSeoName?` (the patch page: About, Device,
Emulate, Source tabs), `edit-patch/:patchSeoName?` (the metadata and file form,
`CreateAndEditPatchPage`), `create-patch`, `device`, `login`. Nginx already
serves `index.html` for unknown paths (`try_files ... /index.html`), so a new
client route needs no server change.

New route: **`/patch/:patchSeoName/editor`**, a child of `App`, rendered through
`React.lazy` so that the editor, the model and the host adapter are a separate
chunk loaded on that URL only. The page:

1. Resolves the seoName to a patch with the SPA's existing `fetchPatchDetails`
   (the patch id and `compilationType`), as the patch page does.
2. Creates the host once (`createOwlPatchServerHost({ notify, navigate })`)
   with `notify` wired to the SPA's `newDialog` dialog, and
   `host.storage.open(id)`; the answer says `writable` (owner or admin, from
   `/me`) and carries every stored file with its ETag as its version.
3. Builds an `EditorStore` for the main file with `resolve` over the patch's
   other files (abstractions), renders `<Editor>` and the host's save and
   compile controls.
4. Redirects to `/patch/<seoName>` for a patch that is not an editor kind
   (below) and to `patch-not-found` for an unknown one, as the patch page does.

Alternatives: an "Editor" tab on the patch page (`TABS`) would give the canvas
a column of the page's width and mix the editor's keyboard handling with the
page's; a full-page route has the whole viewport. The tab list stays.

### Which patches

The host maps `compilationType` to a `kind` (`pd`, `heavy`, `pdlang` are `pd`;
the rest `other`; a stored `cpp` or none decides by the main file's extension,
so a `.pd` main file is a Pd patch). Rule for the SPA:

| Patch | The patch page | The editor route |
|---|---|---|
| `pdlang` | no "Open in editor" button on the About tab; no device build (`PUT /builds/:id` answers 501, `hasDeviceBuild` is false) | opens; **Compile** (D30) is enabled |
| `pd` (hvcc, a `.pd` main file) | button; device build as today (D16) | opens and saves; Compile is not offered, because the pdlang compile of a Heavy-style patch (`@hv_param`, hv objects) would only list diagnostics. The editor draws unknown objects as broken boxes and keeps them verbatim (D6) |
| `heavy` | as `pd` | as `pd` |
| anything else | no button | redirect to the patch page |
| a `github` entry that is not a stored file (GitHub or WordPress URL) | not part of the set (host-owlps ignores it and never fetches it, C3) | not shown |

A patch with a `.pd` main file and a `cpp` type is treated as `pd`, as
`compilationType` is computed on read.

### Create, open, save

- **Open:** as above. `GET /patch/:id/files/:name` gives the bytes and a strong
  ETag; the host reads them as bytes (not text), so a non-UTF-8 file is kept.
- **Save:** one `PUT /patch/:id/files/:name` per changed file with
  `If-Match: <etag>` (replace) or `If-None-Match: *` (create; the server appends
  to `github`, so the main file stays first). The host never sends the whole
  patch, so a concurrent edit of description or tags in the SPA's form is not
  overwritten. The patch's metadata form (`edit-patch`) stays the only place
  that changes name, tags, published and the like.
- **Conflict:** `412` is a conflict with the current ETag. The editor's reaction
  is the host contract's: reload the set and offer the user the merge;
  never retry blindly (the API answers `428` without a precondition).
- **Create:** the existing create flow (`create-patch`, upload of a `.pd`, type `pdlang` or
  `pd`) stays, and its saved patch opens in the editor from the file list and the Source tab. "New Pd patch" is the second
  entry (section "New Pd patch (B24 L4)" below).
- **Limits:** 256000 bytes per file and 20 files per patch. Since `owlps-pack-7` (host-owlps 0.1.3, L5b) file
  names may have folders (`limits.flatNames: false`): one to three `/`-separated segments (docs/api.md, "File
  names"), each percent-encoded on its own on the wire. A new set with a folder in a name is created by
  `POST /patches` with no files and one `PUT` with `If-None-Match: *` per file, the main file first (uploads
  stay flat); a failed one deletes the new patch again. The Source tab names the tab of a nested file with its
  folders (`lib/voice.pd`, `fileTabLabel` in `spa/src/pdEditor/sourceTab.js`) and opens it in the editor.
  An abstraction reference resolves against the main file's set by its path (`[lib/voice]` is `lib/voice.pd`);
  the API has no rename and no file delete, so neither has the editor's host.

### Compile and device builds

- **Compile** is the editor's own capability (D8): the host's online compiler
  posts to the same-origin proxy at `/api/compile/` (D30: an Express route in
  the API, `401` without a session, `X-Requested-With` required). The default
  base in host-owlps is currently `/compile/` and changes to `/api/compile/` in
  that task. The result is wasm in the browser; nothing is stored.
- **Device builds** (D16) are not in the editor. The patch page keeps
  Device, Save & Compile and the build flow (`PUT /builds/:id`, the OwlProgram
  compiler); the editor page links back to it. For a `pdlang` patch there is no
  device build, as now.

### Anonymous users

- A published patch opens read-only: `GET /patch/:id` and the files are
  anonymous, and `storage.open` answers `writable: false` without a session.
  The editor shows it without edit commands.
- An unpublished patch is retrievable by direct id or seoName today (api.md,
  policy (c)); the route does not change that.
- **Compile** is for signed-in users only (the proxy answers 401): the page
  shows a "Sign in to compile" action that calls `host.identity.signIn`
  (`/api/login?provider=wordpress&returnTo=<this page>`). No new login method.

### What stays of the current Pd patch page

All of it, except the Source tab's drawing of a stored `.pd` file. As designed
here the Source tab kept its read-only SVG (pd-fileutils via `PatchCode`) in
this milestone; the operator's review (D33 (1), cycle 12) changed that: the
editor now opens in the Source tab too. The route stays (DEL7's gates and
pd-editor's `owlps-e2e` use it), see "The Source tab" below.

### The Source tab (D33)

- **Which files.** `spa/src/pdEditor/sourceTab.js` picks each file tab's view:
  a `.pd` file that the API stores for this patch
  (`/api/patch/<id>/files/<name>`) of a `pd`, `heavy` or `pdlang` patch (the
  route's rule, `eligibility.js`) opens in the editor; any other `.pd` file (a
  GitHub or old upload URL, which the editor never fetches, C3) keeps the
  pd-fileutils drawing; `.gendsp` keeps its drawing; other files keep the code
  view (Ace) and its EDIT/SAVE/COMPILE row.
- **Several files.** One editor for the patch's whole stored Pd set, like the
  route, and the existing file tabs stay. A Pd file tab shows that file in the
  one editor: the main file is the patch; an abstraction is opened as a document
  on top of it (`PdEditorSession.show`). This was chosen over one editor per
  tab because a single session saves the set with one ETag per file, resolves
  abstractions from the other files' current (possibly unsaved) contents, and
  cannot hold two diverging copies of the same abstraction.
- **Unsaved edits.** The editor stays mounted (hidden) on non-Pd file tabs and,
  once the Source tab has been shown, on the other page tabs, so a tab change
  keeps its edits. Links that leave the patch page (the
  file-list edit icon) ask first when there are unsaved edits,
  and the browser asks before a reload or close.
- **Shared code.** `PdEditorPanel` (host, session, Save, Compile, the conflict
  reload, the editor) is used by both the route page and the Source tab; the
  Source tab loads it as its own lazy chunk. Same rules: read-only signed out
  or for another user's patch, Save for the owner, Compile for `pdlang` and
  signed-in users through `/api/compile/`; device builds stay with the patch
  page's own buttons.
- **Editor defaults (D33 (3)-(5), pack `owlps-pack-2`, editor 0.1.2).** The
  library's editor opens fitted to the patch (fit-on-open), with its sidebar
  collapsed behind the toggle (`.pde-side-toggle`, with the count badge), and
  shows the Inspector in run mode. `PdEditorPanel` keeps these defaults: it
  passes neither `fitOnOpen=false` nor `sidebarOpen`. Tests that place boxes
  or read the sidebar work from the fitted view and open the sidebar first.
- **Buttons (D33 (2), B32).** Save, Compile, "Sign in to compile" and the
  conflict reload use the site's `btn-large` buttons inside `patchcode-toolbar`
  (the Source tab's own compact style: auto width, 15 px apart), in one row with
  the read-only or "Unsaved changes." note and the links, on the route page and
  in the Source tab.
- **Layout (D34, pack `owlps-pack-3`, editor 0.1.3).** The Pd view is laid out
  as the C++ view: under the "Patch code" heading, where the C++ view has its
  `patchcode-toolbar` row, the editor's button row (Save, Compile or "Sign in
  to compile", the read-only or status note, the conflict reload); then the
  file tabs (`tab-nav`); then the editor directly in the tab content.
  `PatchCode` renders an empty `.pd-editor-toolbar-slot` there and passes it
  as `PdEditorPanel`'s `toolbarTarget`: the panel renders its row into it
  through a React portal, so the one panel (one session, unsaved edits kept
  across file tabs) still owns it; the slot is hidden with the editor on a
  non-Pd file tab. The Source tab passes `canvasTabs={false}` (its own file
  tabs show; the editor's breadcrumb, whose ancestor crumbs are buttons, goes
  up from a subpatch or an abstraction), and has no "Open the full-page
  editor" link. The route page keeps its row above its editor, the canvas
  tabs and "Back to the patch page"; the About tab has no "Open in editor".
  The editor shows short titles (`kaos.seq_noarray`, `foo` for `pd foo`) and
  has no Up button.
- **Checks.** Unit: `sourceTab.spec.js`, `PatchCode.spec.js`, `session.spec.js`
  (`show`, an abstraction's edit kept); smoke (`30-spa-smoke`): the stored
  synthetic Pd patch's Source tab shows the editor read-only, no drawing, its
  row above the file tabs, no canvas tabs and no full-page link;
  visual: the `patch-source-pd` view; flow (`82-pd-editor-flow`): signed out
  read-only, signed in edit, tab change, save, reload.
- **pd-fileutils** stays for the `.pd` files the editor does not open; dropping
  it is still a later question.

## Run in the panel (B24 L2)

The one `PdEditorPanel` (the route and the Source tab) has a **Run** button in its row, for `pd` and `pdlang`
patches, signed in or not, read-only or not. It mounts `@pd-editor/run`'s `RunController` (`spa/src/pdEditor/run.js`)
over the session's files and compiles in the browser with the pdlang artefact at `/pdlang/version.json`; a
signed-in user falls back to the compile proxy, a signed-out visitor never does (D9): `run.js`'s `signedInOnly`
gives the run package an online compiler that, signed out, sends nothing and fails the compile at once (cycle 32;
before, the package's fallback sent the compile to `/api/compile/` and showed its 401). States: Run, Compiling…
(disabled), Stop (DSP off), and a message beside the button for a failed compile (the compiler's first error),
for no artefact on the server (D37, `PdEditorPanel.js` `NOT_INSTALLED`: "Run unavailable: the compiler file
(pdlang.wasm) is not installed on this server."; `version.json`, `pdlang.wasm` or `pdlang.js` answering 404; signed
in, after the online compile's own message when that failed too), and for a compiler that cannot start (signed
out: "Sign in to compile online, or use a browser that can load the compiler"). A read-only patch opens in
Run mode but stays silent until Run is pressed (autoplay needs the click). `adc~` patches run with silence only
once the runtime supports input; until then the controller's own message is shown. The real `pdlang.wasm` is not
in the repository: the operator installs it (D37, L3; [install.md](install.md), "Installing the in-browser compiler"). Decision: the existing **Compile** button stays (signed-in `pdlang` patches): it checks a patch
without starting audio, and its diagnostics and Console lines are unchanged.
Run design and sizes: [pd-editor-run.md](pd-editor-run.md).

- **The Parameters strip (B64, `owlps-pack-5`'s editor 0.1.5).** In Run mode the editor shows a Parameters strip
  above the canvas for a patch that reads OWL's parameters (`[r Channel-A]` .. `Channel-E` as sliders,
  `Channel-Push` as a push button): `PdEditorPanel` passes the `RunController`'s snapshot `parameters` and an
  `onParameter` that calls `setParameter` (the value goes to the patch's receive). The same panel shows it on the
  editor route and in the Source tab, signed in and out; a patch with none (`Pd_Seed_Delay`) and Edit mode show no
  strip. Checked by `PdEditorPanel.spec.js` and, with the real pdlang (cycle 28): `Pd_Seed_Kick` signed out shows
  A..E and Push on the route and in the Source tab; Push triggers the kick (silence before), and Channel-E
  (its gain) at 1 against 0 doubles the output's mean RMS at the analyser tap (0.95 against 0.45, route; 0.96
  against 0.44, Source tab; 0.44 again after moving it back).

### The module store (B63)

`run.js` gives the controller the vendored run package's IndexedDB module store (`createBrowserModuleStore`,
database `pd-editor-modules`, in the visitor's browser only; nothing is sent anywhere). There is one store per page
load, made when the first panel opens a patch and shared by every panel after it; its problems (no IndexedDB, a
failed write, a broken entry) are info lines in the panel's Console, never errors, and a store that cannot be made
is none: every Run compiles, as before. Signed in and signed out alike: an entry is a successful compile of exactly
the same compile copy (files, main file, mode, flags) by the same compiler kind and version, so it is the module
Run would make again. `localStorage["pd-editor-app:module-store"] = "off"` switches it off (the package's switch).

- **The pdlang version check (B63, B64).** The store keys in-browser modules by the version pdlang reported when
  it compiled (`pdlang version 0.0.1 (<first 12 characters of version.json's "version">)`). The vendored run 0.1.1
  (`owlps-pack-5`) lets a stored in-browser module play only once the store says that version is confirmed
  (`confirmed('in-browser')`), and otherwise waits for the in-browser engine (the 26 MB pdlang) to start and
  report its version. It asks right after awaiting the store's `off()`, and again when it picks the kinds to
  look up. `run.js`'s wrapper (`checkedStore`) confirms the kind from its own check: its `off()` fetches
  `/pdlang/version.json` (`no-store`, a few bytes, at most 1 s), and `confirmed('in-browser')` is true when that
  build is the one in the store's marker. So a store hit plays with no pdlang download and no wait. Another
  build, no answer, a timeout or an error leave the kind unconfirmed: the controller waits for pdlang
  ("Waiting for pdlang's version before using a stored module"), and its version evicts the old entries if it
  changed (the Run compiles), or confirms them if it did not. The check runs again on every Run until the engine
  itself has confirmed its version in this page load, so a page left open across a pdlang update does not play
  the old build's modules (one small request per Run; a cache per page load would save it but could play a
  module of a pdlang the site no longer serves). `lookup` keeps its own guard (it reuses the result of the check
  `off()` started), so an unconfirmed in-browser module never plays whatever order a caller uses. Tests:
  `run.spec.js` (confirmed after a matching check; not on another build, a failed fetch, a timeout; checked again
  per Run; lookups as before) and `run.store.spec.js` (the vendored `RunController` and `ModuleStore` with a fake
  engine that never starts: a matching version.json plays the stored module; another build or no answer waits
  for the engine).
- **Nothing warms up.** Opening the editor loads no pdlang: the 26 MB artefact downloads only on a Run that
  compiles (a store miss). The store opens IndexedDB when the panel opens, with no network request. A visitor
  who never presses Run downloads nothing.
- **Measured** (pd-editor `owlps-run` setup: `bin/owlps-local` on a scratch port with the cached pdlang
  19c04b2, Chromium in the D21 container, `Pd_Seed_Hypersaw` signed out, a persistent profile closed and
  reopened between Runs; median of 5 rounds, cycle 27, on a busy 16-core host: 1-minute load average 32 to 42):

  | Run | Run to sound (median, range) | pdlang requests |
  | --- | --- | --- |
  | first Run, fresh profile | 4.1 s (3.8 to 4.3 s) | version.json, pdlang.js, pdlang.wasm |
  | after reopening the profile, unchanged patch (store hit) | 0.21 s (0.19 to 0.28 s) | version.json only, none in the next 3 s |
  | after reopening, store off (compile, HTTP cache warm) | 2.0 s (1.8 to 3.7 s) | version.json, pdlang.js, pdlang.wasm (from the cache) |
  | after reopening, version.json names another build | 4.5 s (4.3 to 4.6 s) | as a first Run; the stored module is not played |

  The Console of a hit says `Compiled owl_hypersaw.pd (from the module store: 28857 bytes, ... ms, in-browser
  compiler, pdlang version 0.0.1 (19c04b2ac4d2)); DSP on`. The cycle 25 first Run (2.5 s) was on a quieter host.

  Cycle 28 (`owlps-pack-5`, run 0.1.1 with the wrapper's confirmation; same setup, 5 rounds per run, two runs):

  | Run | Run to sound (median, range) | load average (1 min) | pdlang requests |
  | --- | --- | --- | --- |
  | first Run, fresh profile | 2.3 s (1.9 to 2.4 s); 1.8 s (1.65 to 2.3 s) | 12.9 to 15.0; 4.5 to 7.7 | version.json, pdlang.js, pdlang.wasm |
  | after reopening the profile (store hit) | 0.155 s (0.12 to 0.18 s); 0.12 s (0.11 to 0.18 s) | as above | version.json only, none in the next 3 s |

  Every hit said "from the module store" and none said "Waiting for pdlang"; without the wrapper's
  confirmation run 0.1.1 would start pdlang (and download it) before each of these hits.

## Object help (`owlps-pack-7`)

The vendored editor (0.1.8 in `owlps-pack-7`, 0.1.9 in `owlps-pack-8`, 0.1.10 in `owlps-pack-9`, 0.1.11 in `owlps-pack-10`, 0.2.0 in `owlps-pack-11`, 0.3.0 in `owlps-pack-12`, 0.3.1 since `owlps-pack-13`) shows Pd's object help (`@pd-editor/pd-help` 0.1.0, vendored with it): the object card in
the Inspector and beside the autocomplete list, the context menu's "Help", the `?` key on one selected box and
the palette's "Help for selected box". The help patch opens as a read-only document (`pushDocument(..., {
readOnly: true })`), so the panel's session never holds it and nothing is saved: no Save, no `PUT`. The panel
and the host need no change (the editor takes no new prop).

- **Lazy chunks (D12):** pd-help is loaded on the first card or help, as one chunk for its index and the card
  data (`reference-<hash>.js`, about 100 kB, 21 kB gzipped) and one per help patch (148 files,
  `<name>-help.pd-<hash>.js`, `~` kept in the file name), all under `/assets/` of the SPA's own origin, so the
  existing `/assets/` location of `deploy/nginx/default.conf` serves them (immutable, gzip on the fly like every
  other asset) and so does the Node front door of `bin/owlps-local`. pd-help's `data/help-names.tsv` is a build
  input of the package and is not in the SPA. Brotli: the web image's nginx has the static module only (for
  `pdlang.wasm.br`), which needs a file compressed ahead; these small text chunks get gzip.
- **Checks:** `ci/full.d/78-help-serving.sh` (the web image's nginx with the real `spa/dist`: the card data and the
  `osc~` help chunk answer 200 as JavaScript, immutable, gzip with `Vary` and a body that decompresses to the built
  file, identity for a client without gzip, a missing chunk a 404 and not `index.html`); pd-editor's `owlps-e2e`
  (`?` on a box in the editor route opens "osc~ help" read only with its chunks from the stack's origin, Esc
  goes back, no write request, the stored file unchanged).


## Port tooltips and palette summary search (`owlps-pack-8`)

The vendored editor 0.1.9 (model 0.1.1) shows a tooltip with the port's name and type and puts the same text in the
editor's status line when the pointer rests on, or keyboard focus reaches, a box's inlet or outlet. The palette
search matches object names and also their help summary (`@pd-editor/pd-help`'s card data, the same lazy
`reference` chunk as the object card). The panel and the host need no change (no new prop); nothing is written.
pd-editor's `owlps-e2e` checks both in the editor route (hover on a port of a seed patch's box, a palette search
for a word of a help summary).

## Keyboard connection announcements with Pd's lines (`owlps-pack-9`)

The vendored editor 0.1.10 adds Pd's own wording to the announcements of keyboard connecting: the C key (and Ctrl+K)
announce a connection with `. Pd outlet line: ...` and `. Pd inlet line: ...` from the object help, once the lazy help
data (the same `reference` chunk) has loaded. The panel and the host need no change; nothing is written. pd-editor's
`owlps-e2e` checks the line in the editor route (a box with a connection, the C key).

## The set of `owlps-pack-10`

The vendored set moved to host interface 1.1.0 (additive: `CompileFlags.hostGui`), with the runtime's GUI box table, and
was packed against the pinned in-browser pdlang cb03d63ed. The panel and the host need no change (the SPA's host
spec expects interface version 1.1.0); no schema or login change (D14).

## The Save button (`owlps-pack-11`)

Editor 0.2.0 has optional `onSave` and `dirty` props that add a Save button to the editor's Mode group, next to Edit and
Run. `PdEditorPanel` passes `onSave` (calls `session.save(host.storage)`, rejecting on a conflict or a storage error so the
button shows "Save failed") and `dirty` (`session.isDirty()`), for a writable session only. The host toolbar's own Save
button is gone; Run, Compile, "Sign in to compile" and the conflict's "Reload the latest version" button stay there. The
host still owns If-Match: a conflict sets the reload button and logs the file names. No schema or login change (D14).

## The set of `owlps-pack-12`

The vendored set was repacked against the pinned in-browser pdlang 2fd8de492 (`-fhost-gui` G3a-c): Run mode drives the
widgets by the box table (run-bridge 0.3.0, run 0.2.0, runtime 0.2.2, editor 0.3.0). The host interface stays 1.1.0. The panel and the host need no change; no schema or login change (D14). The in-browser pdlang on the
box must be the one named in `MANIFEST.json`'s pd-editor commit (`docs/install.md`).

## New Pd patch (B24 L4)

My Patches shows a **New Pd patch** tile next to "Create patch", for signed-in users only
(`spa/src/pdEditor/NewPdPatch.js`). The tile opens a small dialog with one field, the name. **Create** runs the
thunk `createNewPdPatch` (`spa/src/pdEditor/createNewPdPatch.js`; the name differs from the dialog's `NewPdPatch.js` by more than
case, so the two files stay apart on case-insensitive file systems):

1. The name is trimmed and must have 1 to 255 characters (a field error otherwise, nothing sent).
2. `host.storage.create` gets one file, `main.pd`, containing `#N canvas 0 50 450 300 12;\n`. The host does
   `POST /uploads` then `POST /patches` with type `pdlang`, unpublished.
3. `host.storage.create` returns a `PatchSet` that has the id but no seoName, and `GET /api/patch/<seoName>`
   answers `400`, so the SPA reads the seoName with one `GET /api/patch/<id>` (`result.seoName`). Neither
   host-owlps nor the vendored tarballs change.
4. The SPA navigates to `/patch/<seoName>/editor`.

Errors: a taken name (`400 "Patch name already taken."`, mapped by the host to `invalid` on field `name`) is
shown as an error under the name field and the dialog stays open, as is a blank or too long name. Any other
failure (the API unavailable, a lost session) is shown in the dialog, which stays open. If the patch was created
but its seoName cannot be read, the message says so and points to My Patches. Signed out, the entry is not
rendered and the thunk refuses without calling the host.

No API, schema or login change. Tests: `createNewPdPatch.spec.js` (success, taken name, signed out, create failure),
`NewPdPatch.spec.js` (the dialog) and the `pd-editor-flow` check (creates a patch against the local server and
opens the editor).

## 4. DEL7's gates and where each lives

DEL7 (GOALS.md): *OwlPatchServer's SPA implements the host interface and opens
every Pd patch in the editor; `pdlang` compilation type; save through the patch
API. Gates: every Pd patch in the library seed set opens and saves back
byte-identical when unedited; end-to-end on the local OwlPatchServer (fake OIDC
login, open, edit, save, compile); conformance suite passes; OwlPatchServer's
`ci/gate.sh` passes.*

### The seed set has no Pd files in it yet

`test/seed/seed.js` writes patch documents to Mongo only. The snapshot's two
`.pd` patches (`hczbitcrusher`, `hczfft`) have `github` entries pointing at
`www.rebeltech.org` upload URLs, not stored files, so the host sees no files
(and must not fetch them, C3). The synthetic set has `delay.pd` and `drone.pd`
as sources served by the fixture mock, not by the API's storage.

The Pd files in this repository are the 11 tracked `.pd` files: nine under
`compiler/test/fixtures` (Flanger, Hypersaw, Kick, KaosSeq x4, Template,
HeavyTest) and the two synthetic sources. All are UTF-8 with LF. pd-editor
already holds copies in `testdata/corpus/OwlPatchServer/` for its model
round-trip test (`packages/model/test/roundtrip.test.ts`, parse and serialise
byte-identical).

"The library seed set" for DEL7 should therefore mean: these 11 files stored
as patches in a local OwlPatchServer (a new Pd seed, T5), one of which is of
type `pdlang`, one with abstractions (`KaosSeq`), owned by a user the fake OIDC
provider can sign in as, and one owned by someone else (read-only case).

### Checks

| Gate | Check | Lives in | Mode |
|---|---|---|---|
| Every seed Pd patch opens and saves back byte-identical, unedited | For each seeded patch: `host.storage.open`, `EditorStore.fromText` per file, `serialize()`, compare with the bytes `GET /patch/:id/files/:name` gave; save of the unedited set sends no `PUT` (changes empty) or an identical body and the ETag is unchanged. Also: the model round-trip over the corpus already in pd-editor | pd-editor `ci/checks/owlps-roundtrip.sh`, needs the D31 launcher | skips with 77 without a sibling OwlPatchServer |
| End to end on the local OwlPatchServer | Playwright in the pd-editor container against D31's instance (port `PDE_OWLPS_PORT`): fake OIDC login, open a `pdlang` patch at `/patch/<seoName>/editor`, edit (add a box), save, reload and see the edit, compile through `/api/compile/` and get wasm, conflict (`412`) after a second save from another session, signed-out read-only | pd-editor `ci/checks/owlps-e2e.sh`, with the SPA built from OwlPatchServer | as above |
| Conformance suite | `runHostConformance` of `@pd-editor/host` against host-owlps over the in-process double (exists: `ci/checks/host-owlps.sh`) and the same suite against the real local API with the seed | pd-editor, `host-owlps.sh` and `owlps-e2e.sh` | always / with the launcher |
| OwlPatchServer's gate | `ci/gate.sh quick` builds the SPA with the vendored tarballs and runs its unit tests (adapter wiring, route redirects, no `defaultProps` regressions) and the smoke of the new route over the fixtures (a page that mounts the editor, no console errors); `ci/gate.sh full` adds the signed-in flow (open, edit, save the Pd patch, reload; signed out and another user's patch read-only). Done in T7: the smoke opens a stored synthetic Pd patch (`test/fixtures/synthetic`, Synthetic Pd Delay) and the flow is `82-pd-editor-flow` (`test/pd-editor-flow.sh`) on the Pd seed | OwlPatchServer: `spa/src/**.spec.js`, `ci/quick.d/30-spa-smoke.sh` and `test/smoke-spa.sh`, a new `ci/full.d/82-pd-editor-flow.sh` | quick / full |
| Compile proxy | `401` signed out, the stub upstream signed in (D30) | OwlPatchServer `api/test`, `ci/full.d` | the parallel task |
| Visual baseline | The route is a new view: add it to `test/visual.sh` and regenerate the baseline as its own commit (D27). Done in T7: the `pd-editor` view | OwlPatchServer | quick |

A check that needs both repos belongs in pd-editor (D31's launcher reuses
OwlPatchServer's compose files, seed and mock OIDC from a sibling checkout), so
OwlPatchServer's own gate does not need pd-editor's container. OwlPatchServer's
gate needs only the vendored tarballs.

## 5. Task split

Each task is inside one repo unless noted. "Pin" names the pd-editor package
versions a task assumes.

| Task | Repo | Work | Depends on | Pins |
|---|---|---|---|---|
| T1 | pd-editor | Peer range `^18.3.0 \|\| ^19.0.0` for `@pd-editor/editor`; a check that runs the editor's typecheck, Vitest and Playwright with React 18 installed in a scratch copy (the probe's recipe); README note | none | editor 0.1.0 -> 0.1.1 |
| T2 | pd-editor | `files` fields; `scripts/pack-for-owlps.sh` (tarballs plus `MANIFEST.json`); tag `owlps-pack-1`; host-owlps default compile base `/api/compile/` (D30) | T1 for the range | editor 0.1.1, editor-core 0.1.0, model 0.1.0, host 1.0.0, compiler-client 0.1.0, host-owlps 0.1.1 |
| T3 | OwlPatchServer | Vendor T2's tarballs; `file:` deps and `overrides`; lockfile; `spa/src/pdEditor/` (host factory, notify to `newDialog`), `PdEditorPage` (lazy), route `/patch/:patchSeoName/editor`, "Open in editor" button on the patch page, unit tests; React stays 18; README fix | T2; the compile proxy (D30) for the Compile button | the T2 set |
| T4 | OwlPatchServer | Compile proxy route (B19 part 4, D30); the parallel task owns it | none | none |
| T5 | OwlPatchServer | A Pd seed: the 11 `.pd` files stored as patches with their files in `DATA_DIR`-style storage, one `pdlang`, one with abstractions, owners matching the mock OIDC users; `test/seed/pd-seed.js` and a README entry; hooks into `ci/full.d` stack setup | none | none |
| T6 | pd-editor | `ci/checks/owlps-roundtrip.sh` and `ci/checks/owlps-e2e.sh` over the D31 launcher | T3, T4, T5, the launcher | the T2 set |
| T7 | OwlPatchServer | Gate: route smoke in `30-spa-smoke`, `ci/full.d/82-pd-editor-flow.sh`, the new visual view and its regenerated baseline (own commit, D27) | T3, T5 | the T2 set |
| T8 | pd-editor | Isolate the editor from host page styles (the `MAIN.PD` finding), tested in a page that loads the site CSS | none | editor 0.1.x |
| T9 | OwlPatchServer | Optional: SPA to React 19 (the probes pass; fix `AddParameterButton`'s `defaultProps` with a test; recheck 31-visual); the editor needs no change | none | none |
| T10 | later | "New Pd patch" in the SPA through `host.storage.create`; `/` in file names (API change, no schema change) and `flatNames: false`; Run mode with sound in the page (`run-bridge`, `runtime`); designed in [pd-editor-run.md](pd-editor-run.md) (cycle 20) | T3 | later versions |

Order for cycle 9: T1, T2, T4 (running now), T5 in parallel; then T3; then T6,
T7, T8. T9 and T10 are backlog.

## 6. Escalation candidates

None blocks this note, and none is raised.

- **A public compile endpoint (D9).** The route as designed has none: Compile
  needs a session. If the operator later wants anonymous users to compile
  (read-only visitors running a patch's sound), the proxy would have to answer
  without a session, which D9 makes an escalation.
- **Schema or login (C4).** The route uses the existing session cookie and
  `/api/me`, the ETag save needs no schema, and `compilationType: "pdlang"` is
  a validator value. A `/` in file names is an API change, not a schema change.
  Showing the editor to users who are not the owner (for example a fork or
  suggest-an-edit flow) would need a new field or collaborator concept: a
  schema change, not in scope.

Also noted, not an escalation: published and unpublished patches are readable
by direct URL under the existing policy (api.md, policy (c)); the editor page
inherits that.

## Appendix: probes

All in scratch clones (`git clone --local`), nothing in the worktrees. The
D24 container is `sh ../loop/scripts/owlps-gate.sh run <cmd>` from the
OwlPatchServer worktree (Node 26.13.1, npm 11.20.0); the D21 container is
`sh ci/container.sh run <cmd>` from the pd-editor clone. `$P` is the session's
`scratch/probe`. Logs are in `.10km/evidence/cycle8-worker4-afjp16ii/`.

1. Baseline SPA: `cp -r spa $P/spa18`; `npm ci`; `npm run build`; `npm test`.
   Result: build ok, `index-*.js` 1,141.54 kB (341.67 kB gzip), 6 files and 46
   tests pass (`spa18-build.log`, `spa18-test.log`).
2. React 19 SPA: `cp -r $P/spa18 $P/spa19`; `npm install react@19 react-dom@19`
   (19.3.1); `npm ls react react-dom`; build; test. Result: single React
   19.3.1; 1,220.91 kB (364.38 kB gzip); 46 tests pass (`spa19-*.log`).
3. Full quick gate on React 19: `git clone --local OwlPatchServer $P/owlps19`;
   copy the probe's `package.json` and `package-lock.json` into `spa/`;
   `sh ../../../loop/scripts/owlps-gate.sh quick` from the clone. Result: 15 of
   15 checks `ok` in 53 s; `31-visual` all views match (`owlps19-quick.log`,
   `owlps19-30-spa-smoke.log`, `owlps19-31-visual.log`).
4. API scan for removed React APIs:
   `grep -rnE "defaultProps|findDOMNode|ReactDOM\.render|createFactory|test-utils|contextTypes|childContextTypes|getChildContext|this\.refs|UNSAFE_" spa/src`:
   18 `defaultProps` (17 on classes, 1 on the function component
   `AddParameterButton`), 9 `UNSAFE_` lifecycles, nothing else.
5. Editor on React 19 (control): `git clone --local pd-editor $P/pde18`;
   `sh ci/container.sh run sh -c "pnpm install --frozen-lockfile && pnpm --filter @pd-editor/editor typecheck && pnpm exec vitest run packages/editor && pnpm exec playwright test -c packages/editor/playwright.config.ts"`.
   Result: 62 Vitest and 56 Playwright pass, 60.00 fps (`pde19-editor.log`,
   `pde19-fps.json`).
6. Editor on React 18: in the clone, `packages/editor/package.json`
   `peerDependencies` set to `^18.3.0 || ^19.0.0`, devDependencies `react`,
   `react-dom` 18.3.1, `@types/react` 18.3.28, `@types/react-dom` 18.3.7;
   `pnpm install --no-frozen-lockfile`, then the same three commands. Result:
   typecheck clean; 62 Vitest and 56 Playwright pass; 60.00 fps, 0.25 ms per
   move; the built demo bundles React 18.3.1 (`pde18-editor.log`,
   `pde18-fps.json`).
7. Second-root cost: a one-file Vite library build of
   `createRoot(document.body).render(createElement('div'))`, production define,
   minified, in `spa18` and `spa19`: 190,560 B (50,055 B gzip) and 296,952 B
   (75,405 B gzip).
8. Packaging: `pnpm --filter @pd-editor/<p> pack --pack-destination $P/tgz` for
   model, editor-core, host, compiler-client, host-owlps, editor (216 kB in
   all; 47 files in the editor tarball, with tests and demo). In a copy of
   `spa19`: `dependencies` `@pd-editor/editor` and `@pd-editor/host-owlps` as
   `file:../tgz/...`, `overrides` for the other four, a probe module
   (`createOwlPatchServerHost`, `EditorStore.fromText`, `<Editor>`) imported from
   `src/index.js`, `npm install`, `npm run build`. Result: install ok, one
   copy of each package; build ok, 462 modules, 1,329.83 kB (401.65 kB gzip)
   against 1,220.91 kB (364.38 kB), CSS +14.9 kB, an 8.4 kB lazy compile chunk
   (`spapkg-*.log`).
9. Runtime check of 8: a Playwright script in the D21 container served the
   build, called the probe's mount function and waited for `.pde-editor`.
   Result: the editor rendered a box `osc~ 440` with toolbar, tabs and sidebar,
   no page errors (`mount-probe.out`, `spa-with-packed-editor.png`).

Not probed: the editor against the real local API with seed data (no Pd seed
exists, section 4), the compile proxy (D30, in progress in another task), and
the SPA with the editor inside the Redux and router tree (T3).
