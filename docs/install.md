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

## The compiler image

`compiler/build.sh OWL2|OWL3` pulls that platform's pinned OwlProgram image
(`compiler/image.conf`, by digest) if it is missing and builds
`opl-compiler:<version>-owl2|-owl3` on top. Never build OwlProgram's own
Dockerfile. `deploy/up.sh` builds both as part of the stack (services `compiler`
and `compiler-owl3`).
