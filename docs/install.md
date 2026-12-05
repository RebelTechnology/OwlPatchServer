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
  `patch-files/`, `build/`, `build-js/`, `build-c/`. **Back that directory up.**
  Mongo has no authentication and is reachable only from the API.
- Secrets live only in `deploy/.env` (mode 600, gitignored). To enable WordPress
  or Google sign-in, set the `OIDC_*` variables before `make-env.sh`, or edit
  `deploy/.env`, then run `deploy/up.sh`.

The full production reference — networks, isolation, nginx routing, security
headers — is in `deploy/README.md`. Terminating TLS and pointing DNS at the
stack is deployment-specific and left to the operator.

## Installing the in-browser compiler

Run mode in the Pd editor compiles a patch in the browser with pdlang built for WebAssembly (26 MB). It is not in
the repository: `scripts/build-pdlang-wasm.sh [--cached-only] [output-dir]` (default `build/pdlang`) builds it from
the newest commit of the `pdlang-loop` branch of the pdlang repo and writes the install layout:

```
version.json                    {"version": "<pdlang commit>"}   (what /pdlang/version.json serves, no-store)
<commit>/pdlang.wasm.gz         gzip -9 (about 10 MB)
<commit>/pdlang.wasm.br         brotli 11 (about 7 MB)
<commit>/pdlang.js              the Emscripten factory
<commit>/SHA256SUMS             sha256sum -c
```

Copy the contents of the output directory into `DATA_DIR/pdlang/` (the `web` container mounts it read-only at
`/pdlang/`). One version is installed at a time. Without it, Run says the in-browser compiler is not installed.

- The pdlang repo is read only: the script clones the commit into scratch and runs that commit's
  `research/wasm-compiler/build.sh` in pdlang's container (`pdlang-ci:c32`, then `pdlang-wasmc:spike`). It never
  builds in the pdlang worktree. `PDLANG_REPO` and `PDLANG_BRANCH` name another clone or branch.
- The first build takes about 15 minutes and 5 GB (LLVM for wasm32, then cargo) and needs the network; the result is
  cached outside the work tree by commit (`PDLANG_WASM_CACHE`, default `$XDG_CACHE_HOME/opl/pdlang-wasm`, 26 MB per
  commit), and the build tree (`PDLANG_WASM_WORK`, default under `$TMPDIR`) keeps LLVM, so a later commit takes a few
  minutes. A cached commit only compresses and installs. `--cached-only` never builds (exit 77 when not cached).
- If the commit's own `pdlang-wasm.patch` no longer applies, the build fails at that step; `PDLANG_WASM_PATCH` names a
  refreshed copy, and the pdlang loop needs to refresh its own.
- Checks: `ci/quick.d/17-pdlang-wasm-script.sh` (the script with the build stubbed) and
  `ci/full.d/76-pdlang-wasm-build.sh` (the real build, from the cache when present).

## The compiler image

`compiler/build.sh OWL2|OWL3` pulls that platform's pinned OwlProgram image
(`compiler/image.conf`, by digest) if it is missing and builds
`opl-compiler:<version>-owl2|-owl3` on top. Never build OwlProgram's own
Dockerfile. `deploy/up.sh` builds both as part of the stack (services `compiler`
and `compiler-owl3`).
