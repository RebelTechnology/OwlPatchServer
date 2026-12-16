# Install

How to run OwlPatchServer, for local development and for production. The repo
is five parts: `spa/` (React SPA, Vite), `api/` (Node), `compiler/` (the patch
compiler service on the OwlProgram image), `deploy/` (docker compose + nginx),
and `test/` + `ci/` (checks).

## Requirements

- **Node ≥ 26** for `api/` and `spa/` (see `api/package.json` `engines`). The
  `compiler/` service runs on its image's own Node and needs no local install.
- **Docker** with the Compose v2 plugin for the stacks. If `docker compose` is
  not present, `deploy/compose.sh` falls back to `docker-compose` or downloads a
  pinned, checksum-verified Compose v2 binary into `.tools/bin`.
- A POSIX shell. All scripts are `sh`.

For moving a running site to a newer checkout, see `docs/upgrade.md`; for shipping a release to the live host
with `deploy/ship.sh` and `deploy/upgrade.sh`, see `docs/deploy.md`.

## Local development stack

Mongo plus the Node API on your machine, seeded with fixture patches. This is
for local runs and the quick gate, not production.

```sh
deploy/gen-env.sh                                            # once; writes the gitignored deploy/.env
deploy/compose.sh -f deploy/docker-compose.dev.yml up -d --build
deploy/compose.sh -f deploy/docker-compose.dev.yml run --rm seed   # load fixture patches
# the API is published on 127.0.0.1:$API_HOST_PORT (from deploy/.env):
curl "http://127.0.0.1:$(sed -n 's/^API_HOST_PORT=//p' deploy/.env)/patches"
```

Tear it down (removes the disposable Mongo data):

```sh
deploy/compose.sh -f deploy/docker-compose.dev.yml --profile seed down -v --remove-orphans
```

The seed replaces the `patches` collection, so re-running it is idempotent. With
no fixture snapshot it uses a synthetic set of 10 patches covering every
compilation type. See `deploy/README.md` for the full dev-stack reference.

### Running the SPA on its own

```sh
cd spa
npm ci
npm run dev        # Vite dev server
npm run build      # production build (what the web image serves)
npm run preview    # serve the built SPA
```

The SPA talks to `/api`, so point a dev proxy or the dev API at it; the local
dev stack above provides the API.

### The Rack page against a local stack

The Rack page (`/rack`) plays library patches' web builds in the browser. To try it
with real builds, all on 127.0.0.1 (no production data or API):

```sh
OPL_SESSION=mine test/rack-browser.sh   # the preview stack, headless Chrome, torn down after
```

It builds the SPA, brings up `test/preview-stack.sh` (Mongo, the API, the compiler
with no network and a single-origin front door; six patches compiled), checks the
Rack page in headless Chrome (search, Add, the rack kept when the nav bar leaves the page and comes back, a device per module, Play: finite and not
silent, the start values, the link, the MIDI keyboard patched to a device's USB, the sequencer's MIDI out playing a library patch, a library patch on the generic device, an empty device from Add passing its input through, a module's device and patch changed in place from its menus and the library search, the link reopening it, a patch page's (About tab) Add to rack appending its patch to the kept rack) and stops everything. Results: `build/rack-browser/`. It needs
docker, node, python3 and a Chrome (Playwright's Chrome for Testing in
`~/.cache/ms-playwright`, or `CHROME=<path>`).

### Running the API on its own

```sh
cd api
npm ci
npm start          # node ./bin/www
```

The API needs Mongo and its environment variables (see `api/example.env`): the
Mongo connection, `PUBLIC_BASE_URL`, session secret, upload/build paths, and the
`OIDC_*` provider settings. Copy `example.env` and fill it in.

## Production stack

One command from nothing to a running site. It writes `deploy/.env` (via
`make-env.sh`) if there is none, builds the `web`, `api`, `compiler` and `mongo`
images, starts them and waits until healthy.

```sh
deploy/up.sh            # bring the stack up
deploy/up.sh down       # stop it (data under DATA_DIR is kept)
```

- Only `web` publishes a port (`${WEB_BIND}:${WEB_PORT}`, `127.0.0.1:8080` by
  default). Terminate TLS in front of it (e.g. Caddy or nginx); the front end
  may use any host and scheme because redirects are relative and
  `X-Forwarded-Proto` is honoured.
- Data lives in bind mounts under `DATA_DIR` (default `deploy/data`): `mongo/`,
  `patch-files/`, `build/`, `build-js/`, `build-c/`, and `pdlang/` (the
  in-browser compiler, installed by hand: below). **Back that directory up.**
  Mongo has no authentication and is reachable only from the API.
- Secrets live only in `deploy/.env` (mode 600, gitignored). To enable WordPress
  or Google sign-in, set the `OIDC_*` variables before `make-env.sh`, or edit
  `deploy/.env`, then run `deploy/up.sh`.

The full production reference — networks, isolation, nginx routing, security
headers — is in `deploy/README.md`. Terminating TLS and pointing DNS at the
stack is deployment-specific and left to the operator.

### Patch files: the API is the only writer (`UPLOAD_PATH`)

`DATA_DIR/patch-files/` is the API's `UPLOAD_PATH` (`/data/patch-files` in the
container). The API checks every folder and file below it with `lstat` before
it reads or writes and never follows a symlink there. On Linux it also opens
the patch's directory and each folder of a file name by descriptor with
`O_DIRECTORY|O_NOFOLLOW` and reads, creates, renames or deletes the file
relative to the last one, so a folder swapped for a symlink after the check is
refused. The folders left empty by a delete, and the move of a new patch's files
into its directory, are walked by descriptor the same way. Elsewhere only the `lstat` check
applies. Keep it safe by making **the API the only process that writes below
`UPLOAD_PATH`**:

- Mount it into the `api` container only (as `deploy/docker-compose.yml` does),
  and run one API process. No second API worker, uploads sidecar, sync job or
  network share (NFS, SMB) that others write to.
- Change files there only with the API stopped: a restore from backup, or
  `migrate/migrate.js --apply`. Never create a symlink below it.
- On Linux 5.10 or later you can also mount the directory with
  `nosymfollow`, so no symlink below it is ever followed whoever wrote it:
  a bind mount of its own, for example in `/etc/fstab`
  `/srv/owl/data/patch-files /srv/owl/data/patch-files none bind,nosymfollow 0 0`
  (use your `DATA_DIR`), then `mount -o remount,bind,nosymfollow <dir>` or a
  reboot, before `deploy/up.sh`.

### Installing the in-browser compiler (`pdlang.wasm`)

The Pd editor's Run compiles a patch in the browser with pdlang built for
WebAssembly (`pdlang.wasm`, 26 MB raw, 10 MB gzip). It is **not in this
repository or the web image**: the operator installs it by hand, one pdlang
version at a time (the latest), gzip-compressed (decision D37). Without it the
site works as before, and Run says so plainly: "Run unavailable: the compiler
file (pdlang.wasm) is not installed on this server." Signed-out visitors compile
in the browser only, so for them Run needs the file; signed-in users fall back
to the online compiler (`/api/compile/`) when the pdlang compile service is
configured (`deploy/README.md`, "pdlang compile service").

**1. Produce the files from pd-editor.** In a pd-editor checkout
(`feature/pd-editor`), with docker and pdlang's CI image for the first build:

```sh
sh scripts/pdlang-for-owlps.sh /tmp/pdlang-install
# or, when the artefact is already in pd-editor's cache (seconds; exit 77 if not):
sh scripts/pdlang-for-owlps.sh --cached-only /tmp/pdlang-install
```

`scripts/pdlang-for-owlps.sh` runs pd-editor's `scripts/build-pdlang-wasm.sh`
(pdlang at the commit pd-editor pins in `testdata/precompiled/manifest.json`;
about 15 minutes and 5 GB on a first build, cached by commit after that) and
writes:

```
/tmp/pdlang-install/version.json                     {"version": "<pdlang commit>"}
/tmp/pdlang-install/<commit>/pdlang.wasm.gz          gzip -9 of pdlang.wasm (about 10 MB)
/tmp/pdlang-install/<commit>/pdlang.wasm.br          brotli -q 11 of pdlang.wasm (about 7.2 MB; see "Brotli")
/tmp/pdlang-install/<commit>/pdlang.js               the loader (69 kB, not compressed)
/tmp/pdlang-install/<commit>/SHA256SUMS              sha256 of the three files above
```

`version.json` is the manifest: the site reads `/pdlang/version.json` (never
cached) and loads `/pdlang/<commit>/pdlang.{wasm,js}` (cached for good, since
the directory names the commit).

**2. Install them.** The files go into `DATA_DIR/pdlang/` (`DATA_DIR` is in
`deploy/.env`; `deploy/make-env.sh` creates the directory), which the `web`
container mounts read-only at `/usr/share/nginx/html/pdlang/`. nginx runs as
uid 101, so the files must be world-readable. Copy the commit directory first
and `version.json` last, so that a browser never reads a `version.json` naming
files that are not there yet:

```sh
DATA_DIR=$(sed -n 's/^DATA_DIR=//p' deploy/.env)
c=$(sed -n 's/.*"version": *"\([0-9a-f]\{40\}\)".*/\1/p' /tmp/pdlang-install/version.json)
mkdir -p "$DATA_DIR/pdlang"
cp -R "/tmp/pdlang-install/$c" "$DATA_DIR/pdlang/"
(cd "$DATA_DIR/pdlang/$c" && sha256sum -c SHA256SUMS)
cp /tmp/pdlang-install/version.json "$DATA_DIR/pdlang/version.json.new"
mv "$DATA_DIR/pdlang/version.json.new" "$DATA_DIR/pdlang/version.json"
chmod -R a+rX "$DATA_DIR/pdlang"
```

No restart is needed. A stack started before this mount existed needs
`deploy/up.sh` once so that `web` gets it; if docker made `DATA_DIR/pdlang/`
itself, it is owned by root: `chown` it to the user that installs the files.
Keep one version: once `version.json` names the new commit, remove the old
commit's directory a day later (a page left open keeps the pdlang it loaded and
may fetch its files again; a new page loads the new one). An uncompressed
`pdlang.wasm` beside the `.gz` is not needed: nginx sends the `.gz` whenever it
exists.

**3. Check.** From the host (`WEB_PORT` from `deploy/.env`, 8080 by default):

```sh
curl -sS http://127.0.0.1:8080/pdlang/version.json
curl -sS -o /dev/null -D - -H 'Accept-Encoding: gzip' "http://127.0.0.1:8080/pdlang/$c/pdlang.wasm"
#   200, Content-Type: application/wasm, Content-Encoding: gzip, Content-Length: about 10 MB,
#   Cache-Control: public, max-age=31536000, immutable
```

Then open a Pd patch's editor (`/patch/<name>/editor`) signed out and press Run:
the patch plays, with no "Run unavailable" note.

#### How `/pdlang/` is served

nginx (`deploy/nginx/default.conf`) and the preview front door
(`test/preview-frontdoor.js`, used by `owlps-local` and the demo server's
local instance) answer the same way, except for brotli, which only the web
image's nginx serves (see "Brotli" below; the front door answers as an nginx
without the module):

| Path | Answer |
|---|---|
| `/pdlang/version.json` | 200, `application/json`, `Cache-Control: no-store` |
| `/pdlang/<40 hex commit>/pdlang.wasm`, with `pdlang.wasm.gz` installed | 200, `application/wasm`, `Content-Encoding: gzip` (the `.gz` as is, `gzip_static always`), `Vary: Accept-Encoding`, `Cache-Control: public, max-age=31536000, immutable`; to a client that does not accept gzip, unpacked (`gunzip on`), without `Content-Encoding` |
| the same, with `pdlang.wasm.br` beside the `.gz`, web image's nginx | to a client that accepts `br`: the `.br` as is, `Content-Encoding: br` (`brotli_static on`), the same `Content-Type`, `Vary` and `Cache-Control`; to any other client the row above |
| `/pdlang/<40 hex commit>/pdlang.wasm`, uncompressed file only | 200, `application/wasm`, the same immutable header (the demo server installs it this way) |
| `/pdlang/<40 hex commit>/pdlang.js` | 200, `text/javascript`, the same immutable header |
| any of those not installed | 404, `no-store` |
| any other `/pdlang/` path (also the `.gz`'s and `.br`'s own URLs) | 404, `no-store` (never the SPA's `index.html`) |

Every one of these answers carries the security headers of
`deploy/nginx/security-headers.conf`. `ci/full.d/76-pdlang-serving.sh` checks all
of it with a stub dist on three layers: the plain nginx base image (no brotli
module), the web image's `nginx` stage (with the module) and the front door;
`ci/quick.d/51-deploy-lint.sh` lints the nginx locations, the brotli includes
and the `web` mount.

#### Brotli

`pdlang.wasm` is 7.2 MB brotli against 10.1 MB gzip (pdlang
`19c04b2ac4d2…`: 26,206,448 B raw, 10,066,980 B `gzip -9`, 7,234,357 B
brotli quality 11). Browsers ask for brotli (`Accept-Encoding: gzip, deflate,
br, zstd`) over HTTPS only, so the saving reaches visitors behind the TLS front
end; over plain http they get the `.gz`.

**How nginx gets the module.** The web image's nginx is nginx.org's
(`nginxinc/nginx-unprivileged:1.27-alpine`, nginx 1.27.5 on Alpine 3.21).
nginx.org publishes no brotli module, and Alpine's `nginx-mod-http-brotli`
packages are built for Alpine's own nginx package (another version and build),
which a dynamic module must match. So `deploy/web.Dockerfile` builds the module
in a stage of its own (`brotli`): the nginx sources of the image's exact
version (`NGINX_VERSION`, set by the base image) and google/ngx_brotli at a
pinned commit, both checked by sha256, `./configure --with-compat
--add-dynamic-module=…/static`, `make modules`. Only the *static* module is
built: it sends the `.br` the operator installs and needs no brotli library at
run time; the filter module (on-the-fly compression, `brotli_types`) is not
used. The `nginx` stage copies `ngx_http_brotli_static_module.so` into the
base image, puts `load_module` at the top of `nginx.conf` and adds
`deploy/nginx/pdlang-brotli-location.conf` and `pdlang-brotli-server.conf`.
The image build therefore downloads two tarballs (nginx.org, codeload.github.com)
and compiles for about ten seconds. When the base image's nginx changes
version, the sha256 check stops the build: update `NGINX_SHA256` in
`deploy/web.Dockerfile` to the new version's tarball.

**How it is served.** For a pdlang file with a `.br` beside it,
`pdlang-brotli-location.conf` rewrites the request to an internal location
(`/pdlang-br/`, `pdlang-brotli-server.conf`) that has `brotli_static on` in
front of the same `gzip_static always` and `gunzip on`. `brotli_static` is not
set in the main pdlang location on purpose: once a client accepts `br` it marks
the request as not taking gzip even when there is no `.br`, and `gunzip` would
then unpack the `.gz` for a browser that does take gzip (26 MB instead of 10;
`76-pdlang-serving` checks this case).

**Without the module, or without the `.br`.** `default.conf` includes the two
files with a `*` pattern (`pdlang-brotli-location*.conf`), which nginx skips
when nothing matches. An nginx with only `default.conf` and
`security-headers.conf` (the plain base image, or any nginx without the
module) loads the same config and serves the `.gz` as before, ignoring a `.br`.
On the web image, a commit directory with no `.br` is served from the `.gz`
only. The `.gz` is always required; the `.br` is optional.

**Producing and placing the `.br`.** `scripts/pdlang-for-owlps.sh` (step 1)
writes it next to the `.gz` in the same commit directory and lists it in
`SHA256SUMS`; `version.json` (the manifest) is unchanged, since it names the
commit and both files belong to it. The script uses the `brotli` command
(`brotli -q 11 -w 24`) when there is one, else node's zlib at the same quality
and window (the host's node, or node in pd-editor's pinned container), and
checks that the file unpacks to `pdlang.wasm`. By hand, for a commit already
installed:

```sh
brotli -q 11 -w 24 -c pdlang.wasm > "$DATA_DIR/pdlang/$c/pdlang.wasm.br"   # or gunzip -c pdlang.wasm.gz | brotli -q 11 -w 24 -c
chmod a+r "$DATA_DIR/pdlang/$c/pdlang.wasm.br"
```

The `.br` must be of the same `pdlang.wasm` as the `.gz` (same commit
directory); install it with the rest of step 2 (copy the commit directory, then
`version.json`). To check, after `deploy/up.sh` has built the web image with
the module:

```sh
curl -sS -o /dev/null -D - -H 'Accept-Encoding: gzip, deflate, br' "http://127.0.0.1:8080/pdlang/$c/pdlang.wasm"
#   200, Content-Type: application/wasm, Content-Encoding: br, Content-Length: about 7.2 MB, Vary: Accept-Encoding
curl -sS -o /dev/null -D - -H 'Accept-Encoding: gzip' "http://127.0.0.1:8080/pdlang/$c/pdlang.wasm"
#   200, Content-Encoding: gzip, Content-Length: about 10 MB
```

### Building the in-browser compiler with `scripts/build-pdlang-wasm.sh`

Run mode in the Pd editor compiles a patch in the browser with pdlang built for WebAssembly (26 MB). It is not in
the repository: `scripts/build-pdlang-wasm.sh [--cached-only] [output-dir]` (default `build/pdlang`) builds it from
a pinned commit of the pdlang repo (`PINNED_COMMIT` in the script) and writes the install layout:

```
version.json                    {"version": "<pdlang commit>"}   (what /pdlang/version.json serves, no-store)
<commit>/pdlang.wasm.gz         gzip -9 (about 10 MB)
<commit>/pdlang.wasm.br         brotli 11 (about 7 MB)
<commit>/pdlang.js              the Emscripten factory
<commit>/SHA256SUMS             sha256sum -c
```

Copy the contents of the output directory into `DATA_DIR/pdlang/` (the `web` container mounts it read-only at
`/pdlang/`). One version is installed at a time. Without it, Run says the in-browser compiler is not installed.

- `PDLANG_REPO` names the pdlang clone (required). The repo is only read: the script clones the commit into scratch and runs that commit's
  `research/wasm-compiler/build.sh` in pdlang's container (`pdlang-ci:c32`, then `pdlang-wasmc:spike`). It never
  builds in the pdlang worktree. `PDLANG_COMMIT` names another commit, or `tip` for the
  tip of `PDLANG_BRANCH` (default `pdlang-loop`).
- The first build takes about 15 minutes and 5 GB (LLVM for wasm32, then cargo) and needs the network; the result is
  cached outside the work tree by commit (`PDLANG_WASM_CACHE`, default `$XDG_CACHE_HOME/opl/pdlang-wasm`, 26 MB per
  commit), and the build tree (`PDLANG_WASM_WORK`, default under `$TMPDIR`) keeps LLVM, so a later commit takes a few
  minutes. A cached commit only compresses and installs. `--cached-only` never builds (exit 77 when not cached).
- The build applies `scripts/pdlang-wasm.patch` (`PDLANG_WASM_PATCH` names another) to the pdlang source: pdlang's own
  `research/wasm-compiler/pdlang-wasm.patch`, refreshed for the pin `2cf05033`. pdlang's copy does not apply
  there (the `inkwell` comment in `Cargo.toml` and the driver's context in `crates/pdlang-driver/src/lib.rs` changed; same changes, other context), so the
  refreshed copy lives in this repo until pdlang takes it over. To move
  the pin, check `git apply --check scripts/pdlang-wasm.patch` in a checkout of the new commit first (refresh with
  `git apply --3way`, then `git diff HEAD`, if it fails). Once pdlang carries a patch that applies, delete the file.
- Checks: `ci/quick.d/17-pdlang-wasm-script.sh` (the script with the build stubbed) and
  `ci/full.d/76-pdlang-wasm-build.sh` (the real build, from the cache when present).

## The compiler image

`compiler/build.sh OWL2|OWL3` builds `opl-compiler:<version>-owl2|-owl3` on that
platform's OwlProgram image (`compiler/image.conf`). Never build OwlProgram's own
Dockerfile. `deploy/up.sh` builds both as part of the stack (services `compiler`
and `compiler-owl3`).

The two images are local, not published: `owlprogram-local:v24.2-hvccfix-owl2` and
`owlprogram-local:v24.2-hvccfix-owl3`, pinned in `image.conf` **by image id**
(both `sha256:7a224759…ff17`, as they have the same base; no registry digest exists).
They are the published v24.2 image (OwlProgram `1329151d`; one image for every platform) with hvcc's two
c2owl templates (`HeavyOwl.hpp`, `HeavyOwlConstants.h`) replaced by the upstream fix
Wasted-Audio/hvcc `be7acce47f108570aed432459f011cd838941d49` ("c2owl: build
parameters without a default value", #489; in no release, v0.18.0 lacks it). That
lets hvcc build the classic `[r Channel-A]` parameters most Pd patches use. Nothing
else differs. `build.sh` does not pull them: if one is missing on a host, it stops
and says so. To make them there, pull the two base images named in `image.conf`
(`OWLPROGRAM_BASE_OWL2`, `OWLPROGRAM_BASE_OWL3`, by digest) and, from the
repo root, with the Dockerfile and the two templates in `compiler/hvcc-fix`:

    docker build --platform linux/amd64 --build-arg BASE=<OWLPROGRAM_BASE_OWL2> -t owlprogram-local:v24.2-hvccfix-owl2 compiler/hvcc-fix
    docker build --platform linux/amd64 --build-arg BASE=<OWLPROGRAM_BASE_OWL3> -t owlprogram-local:v24.2-hvccfix-owl3 compiler/hvcc-fix

A rebuild gets a new id (layer timestamps): check it with matrix B
(`compiler/test/compile-matrix.sh B`, and `OPL_PLATFORM=OWL3`), then pin it. Moving
to a published image once OwlProgram carries the fix means pinning its digest again.
