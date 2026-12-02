# Run mode with sound in the library (design note)

Task `library-run-design` (cycle 20, backlog item B24, issue b88031ad). It follows
[pd-editor-route.md](pd-editor-route.md) (its task T10) and
[pd-editor-integration.md](pd-editor-integration.md). Nothing here is implemented in
OwlPatchServer. The numbers come from packing and building in scratch and from a spike
on a local OwlPatchServer (`bin/owlps-local`, seed data and mock users only, never
production). Evidence: `.10km/evidence/cycle20-worker3-jp0nx07y/` (`sizes.txt`,
`pdlang-sizes.txt`, `spike-*.json`, `*-run-auto.png`, `spike-diff.patch`,
`spike-runMode.js`, `run-spike.mjs`). Packages were packed from pd-editor HEAD
`0f287a4`, pdlang artefact `19c04b2a`. The host was loaded (load average 15 to 21), so
timings are rough.

## Summary

- **Recommendation.** Run mode in the library is feasible with the in-browser compiler
  alone and no change to host 1.0 or to the API. The editor needs three more packed
  packages (`runtime`, `run-bridge`, `wasm-link`) and a new compiler-client. The run
  logic that today lives in `app-standalone` (`App.tsx`, `audio.ts`,
  `compile-worker.ts`, `in-browser.ts`, `compiler-choice.ts`, `artefact.ts`,
  `timings.ts`, `warm-up.ts`) must first become a packable, React-free package in
  pd-editor. Copying it into the SPA, as the spike did, is not acceptable under D13.
- **Cost.** About 115 kB of extra tarballs; about 53 kB brotli of lazy JavaScript and
  `rt.o` loaded on the first Run; and the pdlang compiler, 7.2 MB brotli
  (26.2 MB raw), loaded once per pdlang version and then cached by the browser.
- **The spike played sound** from two seed patches in Chromium. It also found six
  things that break or limit Run (section 6). The two that decide scope: patches with
  `adc~` cannot run (the runtime has no input), and the front doors serve `.wasm` as
  `application/octet-stream`.
- **No schema or login change** is needed for any of the four items. A `/` in file names
  is an API change only (section 4).
- **Operator decisions** are listed in section 7. Signed-out Run needs no public
  endpoint: in-browser compilation covers it. An anonymous *online* compile would be a
  public endpoint (D9, an escalation) and is not proposed.

## 1. What the editor needs from the host

Host 1.0 has `compiler` (optional) and no audio capability. The run logic needs an
AudioContext, an AudioWorklet and a Worker, which are browser features, not host
services. Options:

| Option | Verdict |
|---|---|
| Add a `runner` capability to the host interface (minor version 1.1) | Not needed. The host would only return the browser's own objects. It would touch the frozen interface (D25) for no gain. |
| Put runtime and run-bridge in `@pd-editor/editor` | Rejected: D12 keeps the editor free of audio and compiler weight, and the editor already takes `onWidgetAction`, `widgetValues`, `running`, `compiling` as props. |
| **A new packed package `@pd-editor/run` (name open) holding the run controller, used by the app and the library** | **Recommended.** The host only supplies `compiler` (the online `Compiler`, used as the fallback); everything else is the package's. |

What the package would hold, all of it taken from `packages/app-standalone/src`:
a React-free `RunController` (the store's `mode` drives it: Run compiles and plays,
Edit turns DSP off; `App.tsx` lines 226 to 400), `audio.ts`, `compile-worker.ts`,
`in-browser.ts`, `compiler-choice.ts`, `artefact.ts`, `timings.ts`, `warm-up.ts`,
and `prepareCompile` and the widget value mapping from `run.ts`. The standalone app
then uses the same package, so there is one copy to test (the existing
`app-standalone` Playwright specs keep covering it).

Two dependencies of the moved code must also be packable:

- `compile-paths.ts` imports `editorAbstractionPath` and `joinPath` from
  `@pd-editor/app-standalone-core`, which is not in the packed set and pulls in
  `fflate` and `fake-indexeddb`. The library's flat file names do not need
  `compilePaths` at all, but a later `/` in names (section 4) will. Move the two
  functions into `@pd-editor/model` or into the new package.
- `@pd-editor/host` is a dependency of the glue. In the spike, adding it as a
  direct SPA dependency failed with `ERESOLVE`: host has an optional peer
  `vitest >=5` and the SPA has vitest 4, and a direct dependency is checked where a
  nested one was not. If the glue is inside a packed package, `host` stays nested as
  today and nothing changes. (The spike aliased it in `vite.config.js`.)

### Packages and versions to pack (D32)

The route note's six become nine. Sizes are `pnpm pack` with `"files": ["src",
"README.md"]` (wasm-link already has `["src","rt","README.md"]`):

| Package | Now vendored | To pack | Tarball | Note |
|---|---|---|---|---|
| model, editor-core, host | 0.1.0, 0.1.0, 1.0.0 | same | 14,502; 10,256; 28,866 | unchanged (host stays 1.0.0, D25) |
| editor | 0.1.3 (62,818 B) | **bump** (0.1.4) | 65,141 | HEAD's 0.1.3 content differs from the pinned tarball, so a re-pack needs the bump the pack script requires |
| compiler-client | 0.1.1 (9,767 B) | **0.3.0** | 37,201 | adds `./in-browser` and `./in-browser/worker` (0.2.0, 0.3.0) |
| host-owlps | 0.1.1 | 0.1.1, or bump if its compile base or `compiler` option changes | 15,191 | |
| **runtime** | none | 0.1.0 | 11,811 | needs a `files` field (without it 19,638 B, with tests) |
| **run-bridge** | none | 0.1.0 | 17,438 | needs a `files` field (without it 31,198 B) |
| **wasm-link** | none | 0.1.0 | 58,225 | includes `rt/rt.o` (60,813 B raw) |
| **the new run package** | none | 0.1.0 | not measured (about 30 kB of source) | |

Total of the nine without the new package: 258,631 B, against 141,397 B vendored now:
about **+117 kB** in `spa/vendor/pd-editor/`. `scripts/pack-for-owlps.sh`,
`scripts/pack-for-owlps.mjs` (`PACKAGES`, the `verify` rules) and
`ci/checks/owlps-pack.sh` need the three or four new names. `wasm-link` is an optional
peer of compiler-client, so the SPA lists it (and `runtime`, `run-bridge`) directly
with `overrides`, as the route note does for the other four.

Install facts from the spike:

- An `overrides` entry for `compiler-client` with a new tarball name makes `npm ci`
  fail against the old lockfile (`ENOENT` on a path under `node_modules/@pd-editor/host-owlps/vendor/...`).
  The lockfile has to be regenerated with `npm install`; then `npm ci` works. Plan the
  lockfile as part of the task.
- `npm install` resolves all nine, one copy of each.

## 2. The SPA build and serving

### 2.1 What Vite did with the three special parts

The spike used the SPA's own `vite.config.js` plus one line, `worker: { format: 'es' }`
(required: the compile Worker is a module Worker with imports; the default is `iife`).
The `jsxInJs` plugin only matches `src/**/*.js`, so `.ts` files pass.

| Part | How it is referenced | Result |
|---|---|---|
| AudioWorklet | `import url from "@pd-editor/runtime/processor?worker&url"` | emitted as its own file, `assets/processor-*.js`, 7,031 B |
| Compile Worker | `import url from "./compile-worker.ts?worker&url"`, started with `new Worker(url, { type: "module", name })` | emitted as `assets/compile-worker-*.js`, 25,911 B, with wasm-link bundled in |
| `rt.o` | `import url from "@pd-editor/wasm-link/rt.o?url"` | emitted as `assets/rt-*.o`, 60,813 B |
| pdlang.js, pdlang.wasm | not bundled; fetched at run time from `/pdlang/<commit>/` named by `/pdlang/version.json` | see 2.2 |

All of these land in `/assets/`, which nginx already serves with
`Cache-Control: public, max-age=31536000, immutable` (hashed names).

### 2.2 Where `/pdlang/` is served from, and the headers

`app-standalone` finds the artefact with `new URL("../pdlang/version.json", pageUrl)`.
In the library the editor is at `/patch/<seo>/editor`, so that resolves to
**`/patch/pdlang/version.json`** (404). The spike hit this. The library must pass
`/pdlang/version.json` as the build-time URL (the app's `VITE_PDE_PDLANG_URL`) or, better,
the new package takes the index URL as an option and the SPA gives it the absolute path.

What each layer needs (`/pdlang/version.json`: `no-store`; `/pdlang/<40 hex>/pdlang.wasm`:
`application/wasm` and `Cache-Control: public, max-age=31536000, immutable`;
`pdlang.js`: `text/javascript`, same cache header; anything else under `/pdlang/`: 404
with `no-store`):

| Layer | Today | Change |
|---|---|---|
| **nginx** (`deploy/nginx/default.conf`, production) | `/` falls to `try_files ... /index.html`, so a missing `/pdlang/...` would return **index.html with status 200**, which `instantiateStreaming` would reject on MIME. `gzip_types` has no wasm. | Add `location = /pdlang/version.json` (`no-store`) and `location ~ "^/pdlang/[0-9a-f]{40}/pdlang\.(wasm\|js)$"` with an explicit `types { application/wasm wasm; text/javascript js; }`, the immutable header, `include security-headers.conf` (nginx drops outer `add_header`s in a location with its own), and `try_files $uri =404`. Compression: see 2.3. |
| **Node front door** (`test/preview-frontdoor.js`, used by `owlps-local` and the gate's preview) | `TYPES` has no `.wasm`: **served as `application/octet-stream`, no cache header.** Measured. | Add `.wasm` (and `.o`) to `TYPES` and the immutable header for `/pdlang/<hex>/`. The spike's change was one line (`'.wasm': 'application/wasm'`). |
| **Demo server's local instance (D31)** | It is `owlps-local`, i.e. the front door above, built from a sibling OwlPatchServer checkout. It does not use pd-editor's own `/pdlang/` nginx location. | Nothing separate: the front-door fix plus the artefact being in the SPA's `dist` covers it. |
| **Vite dev and preview servers** (`spa/devServer.js`) | `/pdlang/` is not served. | Optional. Developers can use `?pdlang=off`-style fallbacks, or serve `public/pdlang/`. |

Headers and CSP:

- The CSP in `security-headers.conf` has no `script-src` (only `frame-ancestors`,
  `base-uri`, `object-src`, `form-action`). The compile Worker evaluates `pdlang.js` with
  `new Function(...)`, which a `script-src` without `'unsafe-eval'` would block, and
  compiling wasm needs `'wasm-unsafe-eval'`. **No change is needed now.** The file's
  comment says a `script-src` policy needs checking in a browser first; when one is
  added, it needs `'wasm-unsafe-eval'` and `'unsafe-eval'` (Worker only: a Worker
  has its own CSP from its script's response headers, so the headers of
  `/assets/compile-worker-*.js` matter, and they come from the `/assets/` location).
- `Permissions-Policy` has `microphone=(self)` already. No camera or audio output
  permission is needed for playback.
- The page needs no cross-origin isolation: the runtime and compiler use no
  `SharedArrayBuffer` (the spike ran with the site's current headers).
- Autoplay: the AudioContext must be resumed in a user gesture. Run comes from a click or
  Ctrl+E, so that holds; a "Run" that starts by itself on page load would not.

### 2.3 Getting the artefact into the OwlPatchServer repository

`pdlang.wasm` is **26,206,448 B raw, 10,138,842 gzip -9, 7,234,357 brotli q11**
(`pdlang-sizes.txt`; `pdlang.js` 68,928 raw, 19,136 gzip, 16,986 brotli). It must
not be committed raw: 26 MB per pdlang commit would stay in git forever.

| Option | Repo growth per pdlang version | Serving |
|---|---|---|
| A. Commit the brotli file (`spa/vendor/pdlang/<commit>/pdlang.wasm.br`) and unpack it in `web.Dockerfile` | 7.2 MB | nginx serves 26 MB uncompressed unless `gzip_static` has a `.gz` (10.1 MB); a browser then downloads 10.1 MB, not 7.2 |
| B. Commit the gzip file (10.1 MB) and serve it with `gzip_static on` and `Content-Encoding: gzip` | 10.1 MB | the browser downloads 10.1 MB; no unpacking step; the stock nginx has `ngx_http_gzip_static_module` (not checked on the 1.27 image) |
| C. The image build downloads the artefact from a pinned URL and checks its sha256 | 0 | needs a place to host it, and a build that needs the network; the gate stays offline only if the file is cached |
| D. nginx with the brotli module and `brotli_static` | 7.2 MB | browser downloads 7.2 MB; needs a different nginx image (the pinned one has none, per pd-editor `docs/pdlang-wasm.md`) |

**Decided (D37, cycle 32, from the operator's answer to ESC7):** none of the commit options. `pdlang.wasm` is a
manual install, gzip, one pdlang version (the latest): pd-editor's `scripts/pdlang-for-owlps.sh` writes
`version.json` and `<commit>/{pdlang.wasm.gz,pdlang.js,SHA256SUMS}`, the operator copies them into
`DATA_DIR/pdlang/` (mounted read-only by `web`), and nginx sends the `.gz` with `gzip_static always` (`gunzip on` for
a client without gzip). See [install.md](install.md), "Installing the in-browser compiler". Without the file, Run says
so (pd-editor-route.md, "Run in the panel"). Brotli (cycle 33, option D without a commit): the web image's nginx
has ngx_brotli's static module and sends a `pdlang.wasm.br` installed beside the `.gz` to a client that accepts br
(install.md, "Brotli"). The rest of this section is the analysis the
decision was taken from.

Recommendation (before D37): **A or B, decided by the operator** (listed in section 7): commit one
compressed file, version-named by the pdlang commit, produced by a pd-editor script
(`scripts/pack-for-owlps.sh` extended, reading `build/pdlang-wasm` from
`scripts/build-pdlang-wasm.sh --cached-only`) and written into `MANIFEST.json` with its
sha256. With B the browser downloads 10.1 MB on the first Run in a fresh browser and
nothing after (immutable, plus Chromium's code cache). The user waits for that once per
pdlang version; the app's own cold-start table shows 516 ms Run to sound for a first visit
on localhost, so over the network the download dominates (7.2 to 10.1 MB; at 20 Mbit/s
that is 3 to 4 s). The artefact should start loading when the editor opens (the
app's idle warm-up), not at the first Run. Decided otherwise for the library in B63: no warm-up (it would
download 26 MB for every visitor who never presses Run); a Run of a patch compiled before in this browser plays
from the module store without pdlang (pd-editor-route.md, "The module store").

The pdlang commit must match the one `scripts/precompile.sh` pins, and a
pdlang pin change means a new artefact directory and a new `version.json`; old
directories can stay (browsers hold the old URL until `version.json` changes).

### 2.4 Sizes measured (Vite build in the owlps-gate container)

Baseline: the current SPA with the new tarballs but no run code (so the editor 0.1.3
content change is not counted). `index` is unchanged by the run code.

| File | Raw | gzip | brotli | Loaded |
|---|---|---|---|---|
| `index-*.js` (main chunk) | 1,147,681 | 341,092 | 284,125 | always (unchanged) |
| `PdEditorPanel-*.js`, before | 118,137 | 40,413 | 35,861 | editor opened |
| `PdEditorPanel-*.js`, with run | 134,951 | 46,248 | 40,629 | editor opened (+16.8 kB raw, +4.8 kB br) |
| `audio-*.js` | 9,232 | 4,265 | 3,879 | first Run |
| `in-browser-*.js` | 18,454 | 7,255 | 6,490 | first Run |
| `compile-worker-*.js` | 25,911 | 9,520 | 8,700 | first Run |
| `processor-*.js` (worklet) | 7,031 | 2,901 | 2,653 | first Run |
| `rt-*.o` | 60,813 | 34,754 | 30,690 | first Run |
| **First Run, JavaScript and rt.o** | **121,441** | **58,695** | **52,412** | |
| `pdlang.js` | 68,928 | 19,136 | 16,986 | first Run |
| `pdlang.wasm` | 26,206,448 | 10,138,842 | 7,234,357 | first Run, once per pdlang version |

The chunks are as lazy as D12 asks: the patch list, the patch page and the editor
without Run pay nothing.

## 3. Who can Run, and which patches

### 3.1 Users

| Visitor | Compiler | Run? |
|---|---|---|
| Signed in (owner or not) | in-browser pdlang, or online through `/api/compile/` (D30) when the in-browser one cannot start | yes |
| Signed out | **in-browser only** | yes, as long as pdlang loads |

Measured: signed out, `/api/compile/compile` answers 401 (the app showed "Run failed: Not
the compile service's answer (HTTP 401)" when forced to the online compiler,
`spike-Pd_Seed_HeavyTest-online.json`). In the standalone app the compiler setting `auto`
falls back to the online service when pdlang cannot start; for the library that
fallback is useless signed out and should say so ("Sign in to compile, or use a browser
that can load the compiler") instead of showing the 401.

> **Flag (D9, escalation if wanted):** letting a signed-out visitor use the *online*
> compile endpoint would make `/api/compile/` a public compile service. This note does
> not propose it. In-browser compilation covers signed-out Run with no endpoint change.

Run needs no write access, so a read-only view (not the owner, signed out) can run a
patch. The editor already opens a read-only published patch in Run mode (seen in the
spike: the toolbar read "Run: compiling..." with no controller listening).

### 3.2 Patches and modes

Measured on the 8 Pd seed patches, signed out, in-browser compile
(`spike-*.json`, `*-run-auto.png`):

| Seed patch (type) | Result |
|---|---|
| Pd_Seed_Hypersaw (heavy) | **plays** (`Run` to `playing` 1,974 ms cold; analyser peak 3.0) |
| Pd_Seed_HeavyTest (heavy) | **plays** (1,624 ms cold; peak 0.9) |
| Pd_Seed_Delay (pdlang), Pd_Seed_Flanger (pd), Pd_Seed_Template (pd) | **cannot run**: the compile succeeds but the module exports `pdlang_process_in`, and the runtime refuses it: `not a pdlang runtime module: missing export pdlang_process`. Cause: these patches have `adc~`; `packages/runtime/README.md` lists `adc~` input (`pdlang_process_in`) as not supported. Confirmed with a tone patch (exports `pdlang_process`) and a delay patch (exports `pdlang_process_in`). |
| Pd_Seed_KaosSeq (pd), Pd_Seed_Kick (heavy) | compile fails: `r Channel-A` .. `Channel-D` "has no sender and is not exposed to the host" (an error in pdlang). The run copy only exposes receivers that widgets own. |
| Pd_Seed_Drone (heavy) | compile fails: `Channel-A` is not a valid event name ("hvcc rejects it too") |

The times are one run each on a loaded host (load average 15 to 21), a fresh browser
profile (no HTTP cache), and include the 26 MB download from localhost. They are not
comparable to `app-standalone`'s 516 ms and are not a result of their own.

Consequences:

- **`pdlang` type patches**: Run is the main use. The library's real-world effects
  have `adc~`, so the runtime's input support (a pd-editor task) is the gate for most
  of them. Until then the Run button should say why ("this patch reads audio input,
  which the in-browser player does not support yet") for a module with
  `pdlang_process_in`, not show the raw error.
- **`pd` and `heavy` types**: Run works when the patch compiles under pdlang, which it
  does for Hypersaw and HeavyTest (they use `r Channel-x` where `Channel-x` gets a
  `loadbang` or a widget; a bare `r Channel-D` with no sender does not). OWL
  parameters A to E arrive as `r Channel-A`. A later task could expose `Channel-A..E` as
  host receivers and show five sliders (the standalone app has the widget machinery),
  which would make most Heavy-style patches playable; it is not designed here.
  The route note's rule that Compile is hidden for `pd` and `heavy` (it would "only list
  diagnostics") should be revisited: Run on those types gives the diagnostics in the
  Problems list, and plays when it can.
- **Other types** (`cpp`, `faust`, ...): no editor, no Run. Unchanged.
- **Signed-in users**: the library's current Compile button (`PdEditorPanel`) compiles
  `pdlang` patches and throws the result away. With Run it becomes the check that Run
  does anyway; keep it for the diagnostics-only use or fold it into Run (a decision for
  the task).

## 4. "New Pd patch" through `host.storage.create`

What exists: `host.storage.create(set)` in host-owlps does `POST /uploads` (multipart,
main file first), then `POST /patches` with
`{ name, compilationType: "pdlang", published: false, github: [paths] }` and the upload
token, then `GET /patch/<id>` (`host.ts` lines 324 to 366). It needs a signed-in user,
a name of 1 to 255 characters, flat file names, at most 20 files.

What the SPA needs:

1. A "New Pd patch" entry for signed-in users, next to the create flow (`create-patch`
   stays). A small dialog: the name (the API refuses a taken name with
   `400 "Patch name already taken."`, which `create` maps to `invalid`).
2. The first file: `main.pd` with `#N canvas 0 50 450 300 12;\n`. The host stores it as
   the main file; type is always `pdlang`, unpublished.
3. After `create`, open the editor. The route is `/patch/:seoName/editor`, and
   `GET /api/patch/<seoName>` answers `400` (it takes ids only; measured). The SPA's
   `fetchPatchDetails` is how the existing page resolves a seoName; the new flow has an
   id, so it needs the seoName from `POST /patches` (the API answers `seoName` and
   `url`) or one `GET /patch/<id>`. `host.storage.create` returns a `PatchSet` that
   may not carry it. Check `PatchSet` and add the seoName to host-owlps's result (an
   additive field) or fetch it in the SPA.
4. Read/Run/Save all work as for any patch, and the patch page's other fields (tags,
   description, parameters) are the existing edit form.

No API, schema or login change. SPA only (a button, a dialog, a thunk), plus the
host-owlps question above. Size: small.

## 5. "/" in file names and `flatNames: false`

Status: the API half (task L5a) is done: the rule is in `api/lib/file-names.js` and [api.md](api.md) ("File
names"); host-owlps still has `flatNames: true` until the client half (L5b).

Today, flat names only: `NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/` in
`api/lib/patch-files.js`, `API_FILE_PATH` in `api/lib/patch-field-validators.js`,
`storedEntry`'s `ENTRY` regex in host-owlps, and `limits: { flatNames: true }`. A patch
whose abstractions sit in folders (`lib/voice.pd`) cannot be stored, which D25
anticipated and the standalone app handles (D10, B22).

What changes:

| Where | Change |
|---|---|
| **Stored layout** | A patch's files are `<UPLOAD_PATH>/<patchId>/<name>`. `/` in a name means nested directories under the patch's directory. The existing files are not moved; nothing is migrated. This is a file-system layout extension, **not a database change**: `github` already holds a string per file, and `github` is a string array in MongoDB with no collection validator. |
| `patch-files.js` | A new name rule: segments joined by `/`, each matching today's pattern, no empty segment, no `.` or `..`, a depth limit (for example 3) and a total length limit (200 now). Everything that builds a path from a name (`write`, `read`, `readWithTag`, the temporary-name rename, `removeFile`, the move from `tmp-` to the patch directory at `POST /patches`) must `mkdir -p` and resolve against the patch directory, and must check the resolved path stays inside it (`path.resolve` and prefix check, plus a ban on symlinks: files are written by the API only). `fs.renameSync` of a directory tree needs a recursive move. The per-file lock key and the ETag are per full name, unchanged. |
| `patch-field-validators.js` | `API_FILE_PATH` accepts `/`-separated names, so `/api/patch/<id>/files/lib/voice.pd` is a legal `github` entry. |
| **Routes** | The Express 5 route `/:id/files/:name` does not match a `/`. Two ways: a catch-all `/:id/files/*name` (Express 5 gives an array of segments), or `%2F` in the single `:name`. **Use the catch-all.** `%2F` does not survive nginx: with `proxy_pass http://api:3000/;` (a URI is given) nginx passes the *decoded and normalised* URI, so `%2F` reaches the API as `/`. The same holds for the front door (it forwards the raw path, so it would work there but not in production). Spike check: `GET .../files/lib%2Fx.pd` answers `404 File not found.` today. |
| `multipart` upload | `sanitizeName` takes only the last path component (`split(/[\\/]/).pop()`) and renames. A folder upload (`webkitRelativePath`) would need a new field carrying the relative path, or the editor uses `PUT` only (it does, per file, with `If-None-Match: *`). Recommendation: keep the multipart path flat; `host.storage.create` uses it, so `create` with folder names must instead create the patch with the main file and then `PUT` the other files (up to 20 requests), or `POST /uploads` gets the relative-path field. A decision for the task. |
| Build and device paths | `compiler/` and `routes/builds.js` build from the first `github` entry; `pdlang` and `pd` device builds are not in scope (D16). Check that a `/` in a name cannot reach the OwlProgram command line (shell-safety convention in `contributing.md`): the compile of a `pd` or `heavy` patch with nested files must keep refusing, or quote. |
| `docs/api.md` | The name rule, the route, the `github` form. |
| host-owlps | `limits.flatNames: false`; `NAME`, `ENTRY` and `isOwlFileName` accept segments; `encodeURIComponent(name)` in the file URLs becomes a per-segment encode (`encodeURIComponent` of each segment, joined by `/`). Needs a host-owlps bump and a re-pack. |
| Tests | `api` unit tests for the name rule, traversal (`..`, `%2e%2e`, absolute, backslash, NUL), lock and ETag for a nested file, the move at `POST /patches`; `ci/full.d` flow with a nested abstraction; host conformance with `flatNames: false`. Per `contributing.md`, the fix-a-bug-gets-a-check rule applies to every traversal case. |

**Schema or login change: none.** MongoDB's documents keep their shape (a string array).
**One caveat for the operator, stated plainly because C4 asks for it:** if anyone
decides to also *index* or *query* files by name, or to change what `github` stores, that
would be a schema change and needs an escalation first. This design does neither.

The task is an API change with a security surface (path traversal); it should have a
review by the security-minded gate (`shepherd` or a second reader), not only the unit
tests.

## 6. The spike

Done in scratch, not committed. Method: the SPA copied to scratch; nine tarballs (the
route's six, with compiler-client 0.3.0, plus runtime, run-bridge, wasm-link) packed from
a `git archive` of pd-editor HEAD with workspace ranges pinned; `npm install`; the glue
files copied from `app-standalone/src` into `spa/src/pdEditor/run/` unchanged except
`audio.ts` (an `AnalyserNode` on the output for the test); a reduced run controller
(`spike-runMode.js`, 80 lines, modelled on `App.tsx`) wired into `PdEditorPanel`
(`onWidgetAction`, `running`, `compiling`, `widgetValues`); `/pdlang/` put in
`spa/public/`; `bin/owlps-local` pointed at the scratch checkout with
`PDE_OWLPS_DIR`, on port 8791 (not the demo server's 8742); Chromium (Playwright 1.65.1,
`--disable-audio-output`) drove `/patch/<seo>/editor` signed out. Stack and containers
were stopped afterwards.

What broke, in order:

1. `npm ci` failed against the old lockfile once compiler-client's tarball changed
   (section 1); regenerated.
2. A direct `@pd-editor/host` dependency failed with `ERESOLVE` (vitest peer). Aliased in
   the spike; fixed properly by putting the glue in a packed package.
3. **`/pdlang/version.json` was looked up at `/patch/pdlang/version.json`** (404):
   the default is relative to the page. Fixed by passing `/pdlang/version.json`.
4. **The front door served `pdlang.wasm` as `application/octet-stream`.** The in-browser
   compiler failed with `Incorrect response MIME type. Expected 'application/wasm'`, and
   the app logged "compiling online" and went on to fail on the 401. Fixed in the
   scratch copy with one line in `test/preview-frontdoor.js`.
5. The editor opens a read-only patch **already in Run mode**, so a controller that
   waits for a mode change never starts. The spike started it from a click; the real
   control needs an explicit Run start (and the autoplay rule needs a gesture).
6. `adc~` patches do not run (runtime), and several Heavy-style patches do not compile
   (section 3.2).

What worked: the nine tarballs and the Vite build (489 modules, no change to the SPA's
other config; processor, worker and `rt.o` emitted as assets), the in-browser compiler
(version.json, the Worker, `instantiateStreaming`, compile in the browser), the player,
and sound from Pd_Seed_Hypersaw and Pd_Seed_HeavyTest (analyser peak above zero, context
`running`). Screenshot: `Pd_Seed_Hypersaw-run-auto.png`.
Not covered: widgets driving the patch (the bang and sliders: no widget was clicked), a
signed-in run, the online fallback with a real compile service, the Source tab's
placement of the same panel (the same `PdEditorPanel` is used, so it is expected to
work; not run), Firefox and Safari, and any production-like nginx.

## 7. Task split for later cycles

Order: P1, P2 first (pd-editor), then L1, L2 (OwlPatchServer), then the rest.
"Checks" are the gates a task must pass or add.

Done: **L1** (cycle 22): nginx and the front door serve `/pdlang/`; checked by `ci/full.d/76-pdlang-serving.sh` and `ci/quick.d/51-deploy-lint.sh`.

Done: **L2** (cycle 23): `owlps-pack-4` vendored (ten tarballs), `PdEditorPanel` has Run (see [pd-editor-route.md](pd-editor-route.md), "Run in the panel"); checked by the spa Vitest, `30-spa-smoke` and `82-pd-editor-flow` (stub artefact, no real wasm).

| Task | Repo | Paths | Work | Checks | Size |
|---|---|---|---|---|---|
| **P1** run package | pd-editor | new `packages/run` (name open); moves from `packages/app-standalone/src`; `packages/app-standalone` imports it | the React-free `RunController` and the glue of section 1; `compile-paths` helper dependency resolved (`editorAbstractionPath`, `joinPath` into `model` or the package); `index URL` as an option; a clear message for modules with `pdlang_process_in` | `ci/checks/app-standalone.sh` unchanged and green; new Vitest for the controller (fake player, fake compiler); `ci/checks/owlps-pack.sh` | large |
| **P2** pack set | pd-editor | `scripts/pack-for-owlps.{sh,mjs}`, `packages/{runtime,run-bridge,wasm-link,run}/package.json` (`files`), `ci/checks/owlps-pack.sh`, version bumps | nine or ten tarballs, MANIFEST, optional compressed pdlang artefact with its sha256 (section 2.3); the Curator tags `owlps-pack-<n>` | `owlps-pack` check | medium |
| **P3** runtime input | pd-editor | `packages/runtime` | support `pdlang_process_in` (`adc~`): silence or microphone input; without it most library effects cannot run | `runtime` check, a browser test with a delay patch | medium to large (needs the operator's choice on microphone use) |
| **P4** OWL parameters (optional) | pd-editor | `packages/run`, editor widgets | expose `Channel-A..E` as host receivers with sliders | run-bridge and Playwright checks | medium |
| **L1** serving | OwlPatchServer | `deploy/nginx/default.conf`, `deploy/web.Dockerfile`, `test/preview-frontdoor.js`, `ci/quick.d/51-deploy-lint.sh`, a new `ci/full.d` check | the `/pdlang/` locations and MIME, the front door's `.wasm` type and cache header, an unknown `/pdlang/` path is 404 (not index.html) | deploy lint; a full check that fetches version.json and the wasm and asserts type, cache and status; `docs/install.md` | medium |
| **L2** Run in the editor | OwlPatchServer | `spa/package.json`, `spa/package-lock.json`, `spa/vendor/pd-editor/`, `spa/vite.config.js` (`worker.format`), `spa/src/pdEditor/PdEditorPanel.js` and its spec, `docs/pd-editor-route.md` | vendor the new set; mount the controller; Run button states; signed-out message; Source tab and route both (one panel); revisit the Compile button | `spa` Vitest; `30-spa-smoke` (the route and Source tab show Run); `82-pd-editor-flow` (Run with a stub pdlang artefact, no real wasm); `31-visual` baseline in its own commit (D27) | medium |
| **L3** artefact (done, cycle 32, D37: a manual install, not committed) | OwlPatchServer | `docs/install.md`, `deploy/nginx`, the `web` mount of `DATA_DIR/pdlang/` | the install procedure, `gzip_static`, the plain "Run unavailable" message | `51-deploy-lint`, `76-pdlang-serving` (the `.gz` with `Content-Encoding: gzip`), the panel and run tests, `test/pd-editor-flow.sh` | small |
| **L4** New Pd patch | OwlPatchServer (and pd-editor if host-owlps changes) | `spa/src/pdEditor/`, a button in the patch list or `CreateAndEditPatchPage`, `packages/host-owlps/src/host.ts` (seoName) | section 4 | `spa` Vitest; `82-pd-editor-flow` creates and opens | small to medium |
| **L5** folders in names | OwlPatchServer then pd-editor | `api/lib/patch-files.js`, `api/lib/patch-field-validators.js`, `api/routes/patch.js`, `docs/api.md`, `api/test/*`; then `packages/host-owlps/src/{host,names}.ts` | section 5 | `api` Vitest including traversal cases; a full flow; host conformance with `flatNames: false`; `owlps-roundtrip` and `owlps-e2e` in pd-editor | large |
| **L6** e2e | pd-editor | `ci/checks/owlps-e2e.sh` | Run on a seed patch through `bin/owlps-local` (this spike as a check, with a fake or fixed AudioContext sink) | `owlps-e2e` | medium |

### Needs the operator

1. **How the pdlang artefact is shipped** (section 2.3): commit a compressed file
   (10.1 MB gzip, or 7.2 MB brotli with an nginx that can serve it), or download it
   at image build time from a hosted URL. This decides the repository growth per pdlang
   version and the first-run download.
2. **Whether the library should ever compile for signed-out visitors online.** This note
   says no: it would be a public compile endpoint (D9) and an escalation. If the answer
   stays no, signed-out Run depends on the in-browser compiler only.
3. **Microphone input** for P3: `adc~` patches need an input. Silence (no permission
   prompt) or the microphone (a prompt, and the `Permissions-Policy` already allows
   `microphone=(self)`).
4. **Priority of P3 against L2.** Without P3, 3 of the 8 Pd seeds cannot run and the
   library's effects mostly cannot.

### Text for the Planner: escalations

- No escalation is needed for L1 to L4: no schema or login change, and no public
  endpoint.
- **L5 (folders in names): no schema change, no login change** (section 5), so C4 does
  not require an escalation. It is an API change with a path-traversal surface; raise
  it as a high-severity review request when the task is planned.
- **A public online compile for signed-out users** (D9) would be an escalation; not
  proposed.

## 8. Not covered

- Whether the nginx 1.27 image already maps `.wasm` (`application/wasm`) in
  `mime.types` and has `gzip_static`: not run (the image was not available locally).
  The recommended `types { application/wasm wasm; }` and `gzip_static` need
  the same check in L1's full gate.
- Real network timing of the 7 to 10 MB download, Firefox and Safari, mobile.
- Widgets and the bridge in the library (the spike did not click one).
- The brotli-compressed file's served path: done in cycle 33 (install.md, "Brotli").
