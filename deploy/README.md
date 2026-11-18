# deploy/

## Local development stack (PH2 preparation)

Mongo and the existing Node API (`api/`), seeded, on your machine. Production compose and
nginx files will live here too (DEL5); this is only for local runs and the quick gate.

| File | What |
|---|---|
| `docker-compose.dev.yml` | `mongo` (mongo:4.4, tmpfs data, no published port), `api` (published on `127.0.0.1:$API_HOST_PORT` only), `seed` (one-shot, profile `seed`). No named volumes. |
| `docker-compose.dev.mongo-port.yml` | Optional override: also publish Mongo on `127.0.0.1:$MONGO_HOST_PORT`. |
| `api.dev.Dockerfile` | node:20 image of `api/` only. `api/Dockerfile` (PHP, OwlProgram toolchain, emscripten, faust) is left alone. |
| `gen-env.sh` | Writes the env file: project name from `$LOOP_SESSION` (else `opl-dev`), two free loopback ports, random secrets. Refuses to overwrite. `deploy/.env` is gitignored. |
| `compose.sh` | Runs Compose v2: `docker compose` if installed, else `docker-compose`, else downloads the pinned v2.29.7 binary (sha256 checked) to `$LOOP_ROOT/.tools/bin` (or `build/bin`). This host has no compose plugin. |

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
API creates users at login; the migration, PH4, loads the real ones), so author names of
seeded WordPress authors are not resolved until their users exist.
`--dry-run` prints the count without touching Mongo; `--synthetic` ignores the snapshot.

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
`COMPILER_URL`, `COMPILE_TIMEOUT`; see `docs/api.md`, `PUT /builds/:id`), which this stack does not run yet (PH4):
here `PUT /builds/:id` answers `502`. The PHP builder's settings (`PATCH_BUILDER_PATH`, `HEAVY_BUILD_SCRIPT_PATH`,
`BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`) are gone; `JS_BUILD_TYPE` is optional (default `min`).
