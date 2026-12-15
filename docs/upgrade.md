# Upgrading a running site

How to move a running production stack (`deploy/docker-compose.yml`, started with `deploy/up.sh`) from the code of
19 November (commit `b7e65c0`, "Merge cycle11-worker3-n59t5voi", which the live site runs) to the current `main`.
The same steps work from any older checkout of this repository whose stack has the same services: what changed is
listed first so that a later checkout can be judged against it.

The upgrade is a rolling replacement of containers on the same data. It needs a few minutes of downtime (the API,
web and compiler containers are recreated), no change to the data files and no change to the stored documents.
`ci/full.d/95-upgrade.sh` runs exactly these steps on a copy of the live data, including the rollback.

`b7e65c0` is ten commits before `9e79f9f`, the commit this document was first written against. Those ten change no
deployment file (`deploy/`, `compiler/`, the package files): they send the OIDC client secret in the token request
body (`client_secret_post`, c3db949, the fix found at the cutover, which the live tree may carry by hand), hide the
Google button until Google OIDC is set up, and add `migrate/tag-by-type.js`, tests and docs. Everything below holds
for both. For the scripted form of these steps, see `docs/deploy.md`.

## What changed since 19 November

| Part | Change | What it needs |
|---|---|---|
| Images | `api` and `web` are rebuilt from the new sources. `web` mounts a new directory, `DATA_DIR/pdlang`. | `compose up --build`; the directory is created by `deploy/upgrade-env.sh`. |
| Compilers | One compiler service per platform: `compiler` (OWL2) and the new `compiler-owl3`. Each is built on a local toolchain image (`compiler/image.conf`, `OWLPROGRAM_IMAGE_OWL2` and `_OWL3`, pinned by image id) that is in no registry. | The two toolchain images on the host before anything else (step 1). |
| Env file | New required settings: a toolchain image, its commit and the compiler image's name per platform; optional ones for the background build queue. `OWLPROGRAM_IMAGE` and `COMPILER_IMAGE` are gone. `make-env.sh` refuses to overwrite a file. | `deploy/upgrade-env.sh` (step 3). |
| Database | New collections `builds`, `collections`, `counters`, `devices`, `runs`, with their indexes. The API creates them when it starts. No existing document changes: every new patch and user field is optional, and a SysEx build with no build record is read as an OWL2 build made by the image of 18 November. | Nothing to convert (step 5 checks it). |
| Files | The API now also writes below `DATA_DIR/patch-files`: `avatars/`, `collection-media/` and the preview recordings. | The directory is already writable by the API's user. |
| Rules | A patch can store at most `UPLOAD_MAX_FILES` (20) source files. A patch stored with more can still be read and built, but saving it is refused until files are removed. | See "Patches over the file limit". |

Collections and the editor role: a user with `isAdmin` or `isEditor` set in the `users` collection may write
collections. `isAdmin` comes from the sign-in claims; `isEditor` is set by hand, for example
`db.users.updateOne({ wpUserId: <id> }, { $set: { isEditor: true } })` in the Mongo container.

## Before you start

- A checkout of the new commit on the host, in the directory the stack was started from, with `deploy/.env` (or
  the file you pass to `--env-file`) of the running stack. Commands below assume that directory and
  `ENV=deploy/.env`. The old checkout stays available for the rollback: keep it as a second worktree, for example
  `git worktree add ../site-old b7e65c0` (or `git stash`/`git checkout` in place if you prefer).
- Docker with Compose v2 (`deploy/compose.sh` finds or downloads it), and network access to build the `api` and
  `web` images (npm).
- Disk for the two new images and a backup of the database (a few MB).
- Nothing in `DATA_DIR` is changed by the upgrade, but back it up as you always do before a deployment.

## Steps

### 1. Put the toolchain images on the host

`compiler/image.conf` pins two local images by id. They are the published OwlProgram v24.1 images with two hvcc
templates replaced, and they are in no registry, so an id built elsewhere is not the one pinned. Two ways:

- Copy them from a host that has them (the id is kept):

  ```sh
  docker save owlprogram-local:v24.1-hvccfix-owl2 owlprogram-local:v24.1-hvccfix-owl3 | gzip > toolchain.tar.gz
  # on the live host
  gunzip -c toolchain.tar.gz | docker load
  ```

- Or build them as `docs/install.md` ("The compiler image") says and pin the new ids in `compiler/image.conf`
  (a rebuild gets a new id).

Check that both ids named in `compiler/image.conf` exist:

```sh
. compiler/image.conf
docker image inspect "$OWLPROGRAM_IMAGE_OWL2" "$OWLPROGRAM_IMAGE_OWL3" --format '{{.Id}}'
```

The compilers' own images (`opl-compiler:0.2.0-owl2`, `-owl3`) are built from these by `compose up --build` (step 4);
they are local too. The old image `opl-compiler:0.1.0` stays on the host for the rollback.

### 2. Back up the database

```sh
docker exec <project>-mongo mongodump --db owl --archive --gzip > owl-before-upgrade.archive.gz
cp deploy/.env deploy/.env.backup
```

`<project>` is `COMPOSE_PROJECT_NAME` in the env file. Keep both files until the upgrade has run for a while.

### 3. Update the env file

```sh
deploy/upgrade-env.sh deploy/.env
```

It keeps every value in the file (session secret, OIDC settings, ports, public URL, data directory) and adds the
settings the new compose file requires, taking them from `compiler/image.conf`. It drops `OWLPROGRAM_IMAGE` and
`COMPILER_IMAGE`, creates `DATA_DIR/pdlang`, and keeps the old file as `deploy/.env.before-upgrade`. Running it
again changes nothing. It stops without touching the file when a toolchain image is missing (step 1).

The background build queue is off (`BACKGROUND_BUILDS=0`), and so are on-demand OWL3 builds (`ON_DEMAND_BUILDS=0`).
To build the missing OWL3 builds overnight, or when a signed-in user asks for one, set them to `1` afterwards and see
`docs/api.md`, "Build queue".

### 4. Build the new images while the old stack still runs

```sh
deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml build
```

This builds `api`, `web`, `compiler` and `compiler-owl3`. The running containers are not touched, so the site stays
up. A failure here costs nothing: fix it, or stop.

### 5. Save the state of the data

```sh
mkdir -p build/upgrade
deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml run --rm --no-deps -T \
  -v "$PWD/migrate:/migrate:ro" -v "$PWD/build/upgrade:/out" api node /migrate/upgrade-check.js --save /out/before.json
```

`migrate/upgrade-check.js` is read only and prints counts and field names, never a patch or a user. Before the
upgrade it reports the new indexes as missing (expected) and stores the counts and a digest of the patch and user
documents. Its last line must be `RESULT ok`. The line "patches the API would not save as they are" is information,
not a failure.

### 6. Replace the containers

```sh
deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml up -d --build --remove-orphans --wait
```

Compose recreates `api`, `web` and `compiler`, starts `compiler-owl3`, and waits until every service is healthy.
The API creates the new collections and indexes as it starts. Mongo is not recreated. Sessions survive: users stay
signed in.

### 7. Verify

```sh
deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml run --rm --no-deps -T \
  -v "$PWD/migrate:/migrate:ro" -v "$PWD/build/upgrade:/out:ro" api node /migrate/upgrade-check.js --compare /out/before.json
```

It must end with `RESULT ok`, and say that the patches and users are exactly as saved: the same counts, the same
documents, every index the API creates present, every patch readable. Then, through the site's own address (`$URL`
is `PUBLIC_BASE_URL`):

```sh
curl -fsS "$URL/api/patches" | head -c 100                      # {"count":...}: the same count as before
curl -fsS -o /dev/null -w '%{http_code}\n' "$URL/"              # 200
curl -fsS -o /dev/null -w '%{http_code}\n' "$URL/api/me"        # 200
curl -fsS -o /dev/null -w '%{http_code}\n' "$URL/api/builds/<a published patch id>?format=sysex"   # 200
docker compose ps                                               # (via deploy/compose.sh) every service healthy
```

The read-only parity check `node migrate/parity.js --source <the live-data copy> --base "$URL"` compares every
patch page, list and build with the old site's answers; it takes minutes on the full site. In the browser, sign in
and open a patch, its Play tab and the Rack page.

### 8. Optional: the in-browser compiler

`DATA_DIR/pdlang/` is empty after the upgrade: the editor's Run says the compiler is not installed, as before.
Install it as `docs/install.md` ("Installing the in-browser compiler") says, and turn on the `pdlang` profile
(`deploy/README.md`) if the signed-in compile proxy is wanted. Neither is needed for the upgrade.

## Rollback

The new code only adds collections, indexes and files, and the old code ignores them, so going back is replacing
the containers again. The database is not restored unless it was damaged.

```sh
deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml down --remove-orphans
cp deploy/.env.before-upgrade deploy/.env
cd ../site-old                                   # the checkout of the old commit, with the old compose file
deploy/compose.sh --env-file <the same env file> -f deploy/docker-compose.yml up -d --build --wait
```

`--build` is needed: the old and the new compose files both name the images `<project>-web:latest` and
`<project>-api:latest`, which hold the new code after step 6, and `up` without it would start them again under the
old compose file. With it, `up` rebuilds the old `api` and `web` images from the old sources (network access for
npm) and starts the old compiler from `opl-compiler:0.1.0` (the old image is on the host: step 1 did not remove it).
`deploy/upgrade.sh` avoids the rebuild: it tags the running images `<project>-web:rollback` and `-api:rollback`
before it builds, and `--rollback` puts them back (`docs/deploy.md`). Verify as in step 7, except
`upgrade-check.js`, which belongs to the new checkout.

What the old code does to data written by the new code: it never reads `builds`, `collections`, `counters`,
`devices` and `runs`. It drops the fields it does not know (a fork link, a licence, an original author, a preview
recording, a patch's GitHub link) from a patch the first time that patch is saved through it, and a user's profile
fields stay unread. Everything else is unchanged. To go back to the data as it was at step 2, restore the backup
after stopping the stack, then start the old one:

```sh
docker exec -i <project>-mongo mongorestore --gzip --archive --drop --nsInclude 'owl.*' < owl-before-upgrade.archive.gz
```

That discards every edit, star, sign-in and new collection made since the backup. Upgrading again after a rollback is
the same steps.

## Patches over the file limit

On the live data of 7 December, 20 patches list more than 20 source files (up to 86). Reading, downloading and
building them is not affected. Saving one through the new API answers a field error for `github` until files are
removed from it. The limit is `UPLOAD_MAX_FILES` in the API's environment; `docker-compose.yml` does not pass it, so
to raise it add `UPLOAD_MAX_FILES: "100"` to the `api` service's environment. `upgrade-check.js` reports how many
patches are in this state.

## Check

`ci/quick.d/54-upgrade-env.sh` (offline) runs `deploy/upgrade-env.sh` on an env file written by the 19 November
`make-env.sh`. `api/test/upgrade-check.test.js` covers `migrate/upgrade-check.js`. `ci/full.d/95-upgrade.sh` runs the
whole procedure on the live dump (`$OPL_ROOT/opl-migration-full`, skipped when it is absent): the old code's stack on
the dump, steps 2 to 7, the rollback, and the upgrade again, printing counts only.
