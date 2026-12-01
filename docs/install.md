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

### The in-browser compiler under `/pdlang/`

The editor's Run loads pdlang's in-browser compiler from the web container, as
public static files like `/assets/` (no sign-in). nginx (`deploy/nginx/default.conf`)
and the preview front door (`test/preview-frontdoor.js`, used by `owlps-local`)
answer the same way:

| Path | Answer |
|---|---|
| `/pdlang/version.json` (names the current pdlang commit) | 200, `application/json`, `Cache-Control: no-store` |
| `/pdlang/<40 hex commit>/pdlang.wasm` | 200, `application/wasm`, `Cache-Control: public, max-age=31536000, immutable` |
| `/pdlang/<40 hex commit>/pdlang.js` | 200, `text/javascript`, the same immutable header |
| either of those two not present | 404, `no-store` |
| any other `/pdlang/` path | 404, `no-store` (never the SPA's `index.html`) |

Every one of these answers carries the security headers of
`deploy/nginx/security-headers.conf`. `ci/full.d/76-pdlang-serving.sh` checks all
of it on both layers with a stub dist; `ci/quick.d/51-deploy-lint.sh` lints the
nginx locations.

The files themselves are not in the repository or the image yet. They come from
the SPA's build output (`spa/dist/pdlang/`, copied by `web.Dockerfile` with the
rest of `dist`), once task L3 of `docs/pd-editor-run.md` adds them: the
compressed artefact (gzip or brotli, the operator's choice), its manifest and the
`version.json` writer. If L3 keeps the artefact outside `spa/public/` (for example
`spa/vendor/pdlang/`), it adds a `web.Dockerfile` step that unpacks or copies it to
`/usr/share/nginx/html/pdlang/<commit>/`. Until then every `/pdlang/` path is a 404. nginx does not
compress wasm on the fly (`gzip_types` has no `application/wasm`); serving the
precompressed file (`gzip_static`) is L3's.

## The compiler image

`compiler/build.sh` pulls the pinned OwlProgram image (`compiler/image.conf`, by
digest) if it is missing and builds `opl-compiler` on top. Never build
OwlProgram's own Dockerfile. `deploy/up.sh` builds it as part of the stack.
