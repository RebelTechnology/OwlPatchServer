# deploy/

## Production stack

One command from nothing to a running site: `deploy/up.sh` (writes `deploy/.env` with `make-env.sh` if there is none,
builds the images, starts everything and waits until every service is healthy). `deploy/up.sh down` stops it.

| File | What |
|---|---|
| `docker-compose.yml` | The stack: `web`, `api`, `compiler` (OWL2), `compiler-owl3`, `mongo`; `pdlang-compiler` with the `pdlang` profile (below). |
| `web.Dockerfile`, `nginx/` | `web`: the SPA built with Vite, served by nginx-unprivileged (build context: the repo root, see `.dockerignore`). `nginx/default.conf` is the site; `nginx/security-headers.conf` is included in each location. |
| `../api/Dockerfile` | `api`: Node 26 only, no PHP or toolchain, runs as the uid that owns the data directory. |
| `../compiler/Dockerfile` | `compiler` and `compiler-owl3`: one per platform, each built on its pinned OwlProgram image (`compiler/image.conf`; `make-env.sh` copies the names into the env file). |
| `make-env.sh` | Writes the gitignored `deploy/.env`: fresh `SESSION_SECRET`, data directory, uid and gid, port, public URL, OIDC settings. Refuses to overwrite. Its header lists the settings it reads from the environment. |
| `up.sh` | The one command. |
| `docker-compose.oidc-mock.yml` | Test override: adds the mock OIDC provider, inside the API's network namespace. Used by `ci/full.d/90-deploy-stack.sh`, never in production. |

What it does:

- Only `web` publishes a port: `${WEB_BIND}:${WEB_PORT}`, `127.0.0.1:8080` by default. TLS is terminated in front of it.
  Redirects are relative and `X-Forwarded-Proto` is passed on, so the front end may use any host and scheme.
- `frontend` network: web and api (the API reaches the OIDC providers and GitHub through it). `backend` network: api,
  mongo and compiler, `internal` (no route in or out). Mongo and the compilers are on `backend` alone.
- The compilers run with `init: true`, as uid 10001, with no capabilities, 2 GB, 512 processes and a tmpfs for `/jobs`.
  Every container drops all capabilities and sets `no-new-privileges`; web and api have a read-only root file system.
- nginx: files under `/assets/` are cached for good (hashed names), `index.html` never, any other path that is not a
  file is a route of the SPA and gets `index.html`, missing files under `/assets/`, `/site/` and `/audio/` are 404.
  `/pdlang/` (the in-browser compiler, installed by hand in `DATA_DIR/pdlang/`, which web mounts read-only; D37,
  `docs/install.md`, "Installing the in-browser compiler") never falls back to `index.html`: `version.json` is
  `no-store`, `<40 hex>/pdlang.{wasm,js}` are immutable with explicit types, `pdlang.wasm` is sent from
  `pdlang.wasm.gz` with `Content-Encoding: gzip` (`gzip_static always`, `gunzip on` for a client without gzip),
  anything else is 404.
  `/api/` goes to the API with the prefix stripped, and every time-out in front of it is 300 s (the compile time-out is
  180 s, the API's client time-out 210 s). `/patch-library/<rest>` redirects, 301, to `/<rest>` with its query.
  Security headers: `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS and a CSP limited to
  `frame-ancestors`, `base-uri`, `object-src` and `form-action` (a script policy needs a browser check first).
- Data is in bind mounts under `DATA_DIR` (default `deploy/data`): `mongo/`, `patch-files/` (uploaded sources),
  `build/`, `build-js/`, `build-c/`, `pdlang/` (the in-browser compiler, read-only in web). No named volumes. Back that directory up. Mongo has no authentication and is
  reachable only from the API.
- Secrets live only in `deploy/.env` (mode 600, gitignored). To sign in with WordPress or Google, set the
  `OIDC_*` variables when running `make-env.sh`, or edit the file, then `deploy/up.sh`.

Checks: `ci/quick.d/51-deploy-lint.sh` (offline: the compose file validates and keeps its promises, nginx and the API
image have what they must, and `web.Dockerfile` copies every `file:` package of the SPA, such as the vendored pd-editor
tarballs in `spa/vendor/`, into its build stage before `npm ci`), `ci/full.d/90-deploy-stack.sh` (builds and starts the stack under `<session>-dep` on a free
loopback port with the mock OIDC provider, checks the SPA, deep links, `/api`, the 301s, the headers, the audio and
theme files, ports, networks and isolation, signs in and compiles a C++ patch through nginx, then removes everything).

Note: `/api/builds` writes to bind mounts, so the data directory must be writable by `OPL_UID`. Terminating
TLS and pointing DNS at the stack is deployment-specific and left to the operator.

### pdlang compile service (profile `pdlang`)

The pd-editor compiles Pd patches in the browser through its pdlang compile service (pd-editor
`packages/compile-service`), which the API forwards to for signed-in users at `/api/compile/` (`docs/api.md`,
"Compile proxy"). Both compose files have it as the service `pdlang-compiler`, off by default: without the profile
the stack starts as before and `/api/compile/*` answers `503` (signed in) or `401`.

- **Network:** the service listens on 127.0.0.1 only and has no address setting (pd-editor decision D9), so it
  runs in the API container's network namespace (`network_mode: service:api`, like the mock OIDC provider): the API
  reaches it at `http://127.0.0.1:8741`, no other container or host can, and it publishes no port. Recreating `api`
  recreates it.
- **Image:** pd-editor publishes none; the operator builds one and names it in `PDLANG_COMPILER_IMAGE`. It must
  hold node 24 or later (it runs `packages/compile-service/src/main.ts` as it is), pd-editor's
  `packages/compile-service` and `scripts/wasm-link.sh` at their paths relative to each other, a pdlang binary named
  by `PDLANG_BIN` (and `PDLANG_COMMIT`, its commit), `wasm-ld`, `llvm-nm` and the wasi-sdk sysroot that
  `wasm-link.sh` uses. pdlang's CI image (`pdlang-ci:c32`, what pd-editor's `bin/compile-service` runs it in) has all
  but the sources and the binary; for example, a `Dockerfile` `FROM pdlang-ci:c32` that copies a pd-editor checkout
  to `/opt/pd-editor` and a release pdlang to `/usr/local/bin/pdlang`, sets `ENV PDLANG_BIN=/usr/local/bin/pdlang`
  and `CMD ["node", "/opt/pd-editor/packages/compile-service/src/main.ts"]`. Its default command must start the
  service. Files must be readable by `OPL_UID` (it runs as that user, read-only root, a 512 MB tmpfs `/tmp`, no
  capabilities, 1 GB, 256 processes).
- **Turning it on:** add to `deploy/.env`

  ```sh
  COMPOSE_PROFILES=pdlang
  PDLANG_COMPILER_IMAGE=<your image>
  PDLANG_COMPILER_URL=http://127.0.0.1:8741
  ```

  then `deploy/up.sh`. `PDLANG_COMPILER_MAX_BODY` (default 4194304) sets the body limit of both the API's proxy and
  the service. The dev stack takes the same variables (`--profile pdlang`).
- **Checks:** `ci/quick.d/51-deploy-lint.sh` validates both files with the profile on and checks the service
  publishes nothing and sits in the API's namespace; `ci/full.d/75-compile-proxy.sh` tests the proxy against a stub
  service. No gate check runs a real compile service image.

## Local development stack

Mongo and the existing Node API (`api/`), seeded, on your machine. The production stack is above; this one is only for local runs and the quick gate.

| File | What |
|---|---|
| `docker-compose.dev.yml` | `mongo` (mongo:4.4, tmpfs data, no published port), `api` (published on `127.0.0.1:$API_HOST_PORT` only), `seed` (one-shot, profile `seed`), `pdlang-compiler` (profile `pdlang`, see "pdlang compile service" above). No named volumes. |
| `docker-compose.dev.mongo-port.yml` | Optional override: also publish Mongo on `127.0.0.1:$MONGO_HOST_PORT`. |
| `api.dev.Dockerfile` | node:26 image of `api/` only. `api/Dockerfile` is now Node only too; this one stays for the dev stack. |
| `gen-env.sh` | Writes the env file: project name from `$OPL_SESSION` (else `opl-dev`), two free loopback ports, random secrets. Refuses to overwrite. `deploy/.env` is gitignored. |
| `compose.sh` | Runs Compose v2: `docker compose` if installed, else `docker-compose`, else downloads the pinned v2.29.7 binary (sha256 checked) to `$OPL_ROOT/.tools/bin` (or `build/bin`). This host has no compose plugin. |

Container names are `<project>-mongo` and `<project>-api`; the project name comes from `gen-env.sh`.

```sh
deploy/gen-env.sh                                    # once; writes deploy/.env
deploy/compose.sh -f deploy/docker-compose.dev.yml up -d --build
deploy/compose.sh -f deploy/docker-compose.dev.yml run --rm seed
curl http://127.0.0.1:$(sed -n 's/^API_HOST_PORT=//p' deploy/.env)/patches
deploy/compose.sh -f deploy/docker-compose.dev.yml --profile seed down -v --remove-orphans
```

Compose reads `deploy/.env` from the compose file's directory; `ci/quick.d/50-stack.sh`
passes its own throwaway file with `--env-file` instead.

### Seed (`test/seed/`)

`seed.js` replaces the `patches` collection with the seed, so running it again gives the
same state (disposable databases only). Source: `test/fixtures/api/patches.json` when that
snapshot exists (each list entry merged with its `patch-<seoName>.json`); otherwise
`synthetic.js`: 10 patches covering every compilation type (cpp, faust, pd, heavy, gen,
soul, maximilian), a multi-file patch, a patch named `Dr. Strange's "Über" Delay – ✓`, an
unpublished patch, and stars (`starList` of `{userId, timeStamp}`). The seed holds no `users` collection (the
API creates users at login; the migration loads the real ones), so author names of
seeded WordPress authors are not resolved until their users exist.
`--dry-run` prints the count without touching Mongo; `--synthetic` ignores the snapshot.

It also adds the Pd seed (`pd-seed.js`, listed in `test/README.md`): the 11 tracked `.pd` files as 8
patches (one `pdlang`, one with abstractions, most owned by the mock OIDC user wp_user_id 42) whose
files it writes to `UPLOAD_PATH`. The seed job shares the API's `UPLOAD_PATH` (an anonymous volume,
`volumes_from: api`, removed by `down -v`), so the API serves them. `--no-pd` leaves it out; without
it, `UPLOAD_PATH` must be set. With the snapshot the stack holds 28 patches (20 + 8).

### Gate check

`ci/quick.d/50-stack.sh` builds and starts the stack with a throwaway env file in
`build/stack/`, seeds twice, checks `GET /patches` on 127.0.0.1 returns the seeded count,
checks nothing is published beyond 127.0.0.1, then removes containers, network, image and
env file, also on failure. The Docker build cache is kept for speed; `STACK_PRUNE=1` prunes it.

### API settings

`api/lib/config.js` reads these (and throws when a required one is missing or invalid; `api/example.env` lists
them all):

- `PUBLIC_BASE_URL`: the site's public origin. It is the default OIDC redirect URI's base
  (`<PUBLIC_BASE_URL>/api/login/callback`) and the `url` that `POST /patches` returns. The dev stack uses
  `http://127.0.0.1:${API_HOST_PORT}`.
- `SESSION_SECRET`: keys the hash under which sessions and login states are stored in Mongo. The dev compose file
  has a default; set `SESSION_SECRET` in the env file to change it. Never reuse it outside a dev stack.
- `UPLOAD_PATH`: where the API stores patch source files (`<UPLOAD_PATH>/<patchId>/<name>`).
- `OIDC_WORDPRESS_ISSUER`, `OIDC_WORDPRESS_CLIENT_ID`, `OIDC_WORDPRESS_CLIENT_SECRET` (and `OIDC_GOOGLE_CLIENT_ID`,
  `OIDC_GOOGLE_CLIENT_SECRET`): a provider with no issuer (Google: no client id) is off, and
  `/login?provider=<it>` answers 400. The dev stack leaves both off. `test/oidc/provider.js` is a mock provider
  for tests; `ci/full.d/60-oidc-flow.sh` runs the whole login flow against it.

The stack no longer needs any WordPress setting.

### Build settings

`api/lib/config.js` throws unless `SYSEX_PATH`, `JS_PATH` and `C_PATH` (where builds are stored) are set, so the
stack sets them to directories in the container. Patches are compiled by the compiler service (`compiler/`,
`COMPILER_URL`, `COMPILE_TIMEOUT`; see `docs/api.md`, `PUT /builds/:id`), which this stack does not run yet:
here `PUT /builds/:id` answers `502`. The PHP builder's settings (`PATCH_BUILDER_PATH`, `HEAVY_BUILD_SCRIPT_PATH`,
`BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`) are gone; `JS_BUILD_TYPE` is optional (default `min`).
