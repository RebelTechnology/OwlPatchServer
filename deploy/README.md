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
unpublished patch, and stars (`starList` of `{userId, timeStamp}`; there is no users
collection: users are WordPress users, referenced by `author.wordpressId`).
`--dry-run` prints the count without touching Mongo; `--synthetic` ignores the snapshot.

### Gate check

`ci/quick.d/50-stack.sh` builds and starts the stack with a throwaway env file in
`build/stack/`, seeds twice, checks `GET /patches` on 127.0.0.1 returns the seeded count,
checks nothing is published beyond 127.0.0.1, then removes containers, network, image and
env file, also on failure. The Docker build cache is kept for speed; `STACK_PRUNE=1` prunes it.

### Dummy WordPress settings

`api/lib/config.js` throws unless every one of these is set, so the stack supplies dummies:
`WORDPRESS_BASE_URL`, `WORDPRESS_XML_RPC_USERNAME`, `WORDPRESS_XML_RPC_PASSWORD`,
`PATCH_SOURCE_URL_FRAGMENT`, `PATCH_FILES_SOURCE_PATH`, `PATCH_BUILDER_PATH`,
`HEAVY_BUILD_SCRIPT_PATH`, `BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`, `SYSEX_PATH`, `JS_PATH`,
`C_PATH`, `JS_BUILD_TYPE`. (`config.js` also joi-validates them, so empty values fail.)
They only matter for the list request; what needs the real thing:

- `GET /authors` and `GET /patch/...` for patches with `author.wordpressId` call WordPress over XML-RPC (`lib/wordpress-bridge.js`).
- Cookie authentication (`middleware/auth/wordpress.js`) calls WordPress; token (JWT) auth does not.
- Uploading and building patches uses the PHP patch builder and the paths above.

The PH2 changes that remove the need: OIDC replaces the WordPress cookie/XML-RPC lookups
(users and display names come from the token or the user store), and the compiler service
(PH3) replaces `patch-builder.php` and the build paths. Until then these stay dummies.
