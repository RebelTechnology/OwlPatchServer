# Migration

Loads a copy of the live patch library (the Mongo `patches` collection, the WordPress users, the
`patch-files` uploads, the existing builds) into the new site, and checks that the new site then answers what
the live one did.

- `migrate.js`: the migration. A **dry run by default**: it prints every change it would make and writes
  nothing. `--apply` writes. Running it again with the same data changes nothing (`changes=0`), so it is safe
  to re-run after an error or with a fresher copy.
- `parity.js`: the parity check, through the site's HTTP front door.
- `fixtures/synthetic/`: a small synthetic copy in the old schema that exercises every path (below);
  `fixtures/patches.bson` is the same dump as mongodump writes it.
- Checks: `ci/quick.d/53-migrate.sh` (unit tests and a dry run, offline), `ci/full.d/91-parity.sh` (apply on
  a fresh local stack, idempotence, parity, a sample recompiled) and `ci/full.d/92-parity-real.sh` (the same on
  the operator's live-data subset).

Nothing here touches the live site. The operator produces the copy with the read-only commands below.

## What the migration does

For every patch of the dump, with every other field kept as it is:

- **Source URLs.** An upload is stored on the live site as an absolute URL,
  `<protocol>//<host>/wp-content/uploads/patch-files/<dir>/<name>` (`owl-patch-uploader.php`; the old SPA built it
  from the file name as uploaded, so names may hold spaces or non-ASCII, raw or percent-encoded). `<dir>` is the
  patch id, or `tmp-<10 hex>` (or an older `tmp<uniqid>`) when the plugin's clean-up never moved the file. Each
  becomes `/api/patch/<patchId>/files/<name>`, the API's form (`docs/api.md`), and the file is copied to
  `UPLOAD_PATH/<patchId>/<name>`. The file is looked for in `<dir>`, then in the patch's own directory. `<name>` is
  reduced to `[A-Za-z0-9._-]` as the API does for uploads (`My Reverb (v2).soul` → `My_Reverb__v2_.soul`); two
  files that reduce to the same name get `_2`, `_3`. A file the live site no longer has is reported; its URL is
  rewritten anyway (the API answers 404 for it, as the live site did). GitHub URLs are not changed. Anything
  else is kept and reported.
- **Stars.** One star per `userId`, the earliest (the pre-fix star guard let a user star a patch more than
  once, `docs/bugfixes.md`); digit-string user ids become numbers; entries without a user id are dropped.
- **Authors.** `author.wordpressId` stored as a digit string becomes a number.
- **Users.** One `users` document per WordPress user id that is an author or a starrer and is in the WordPress
  users file: `{ wpUserId, displayName, isAdmin: false, identities: [], createdAt }` (`docs/api.md`, "Users";
  the identity is added at the user's first sign-in, `isAdmin` comes from the sign-in claims). An author id
  WordPress does not know gets no user: the patch shows no author name, as on the live site. A user who has
  already signed in keeps the display name from the claims.
- **Builds.** `<seoName>.syx` (`SYSEX_PATH`), `<seoName>.min.js` and `<seoName>.js` (`JS_PATH`),
  `<patchId>/<seoName>.zip` (`C_PATH`)
  are copied to `SYSEX_PATH`, `JS_PATH` and `C_PATH` under the same names, with their modification times (the
  page shows them as "last updated").

Files are copied before the patches are written. Patches already in the target that are not in the dump are
kept and counted. Files in the copy that belong to no patch (deleted patches, files removed from a patch) are
listed and not copied.

No API change is needed for this. `api/lib/patch-sources.js` and the `github` validator still accept the
WordPress URL form; after the cutover nothing stores it any more.

## What the parity check allows

`parity.js` works out what the live API (`OwlServer/web/api`) answered from the copy itself (`lib/old-api.js`),
not from the migration's output, and compares the new site's answers with it. The differences it allows are the
ones the new site makes on purpose:

- lists (`GET /api/patches`, `/api/authors`, `/api/tags`) are an anonymous caller's: unpublished patches are left
  out (the private-patch policy; the old `GET /patches` listed them);
- `GET /api/patches?author.wordpressId=<id>` matches (it never did: `docs/bugfixes.md`);
- one star per user;
- uploaded source URLs point at the API; each is fetched and must have the bytes of the live file.

What it checks, one request at a time: the patch list and the list for every author name and author id, in the
old order with the same summary fields; the authors and tags lists, with and without unpublished patches; every
patch page (`?seoName=` and by id, published or not): every stored field, the author's name, which builds exist;
every uploaded source; every build, byte for byte (downloaded inline, so download counts do not move); and with
`--compile N`, N patches whose sources are all uploads (one of each compilation type first) recompile through the
compiler and give a well-formed `.syx`. Recompiling replaces those patches' builds, so it runs last and only
against a copy. GitHub sources are not fetched (the browser fetches them from GitHub, as before).

## Commands for the operator: the copy of the live data

All read only on the live side: they dump, export and archive; nothing is changed there. Run them on the live
server, in a directory with room for the dump and archives, and copy the results to the deploy host.

**1. The live API's settings.** The paths below come from the running API's environment
(`OwlServer/web/api/example.env` lists them). Read them from wherever it runs:

```sh
# The API as a service (OwlServer web/api/_meta/systemd/owl-api.service): its .env, in the API's directory
grep -E '^(MONGO_CONNECTION_STRING|MONGO_COLLECTION|PATCH_FILES_SOURCE_PATH|SYSEX_PATH|JS_PATH|C_PATH|JS_BUILD_TYPE)=' /path/to/web/api/.env
# or the API in a container (OwlServer docker-compose.yml: container "api")
docker exec api env | grep -E '^(MONGO_CONNECTION_STRING|MONGO_COLLECTION|PATCH_FILES_SOURCE_PATH|SYSEX_PATH|JS_PATH|C_PATH|JS_BUILD_TYPE)='
```

Set them in the shell for the commands below (the values are examples; `MONGO_CONNECTION_STRING` names the
database, for example `mongodb://localhost:27017/owl`):

```sh
MONGO_CONNECTION_STRING='mongodb://...'   MONGO_COLLECTION=patches
PATCH_FILES_SOURCE_PATH=/var/www/.../wp-content/uploads/patch-files
SYSEX_PATH=/.../patch-builder/build   JS_PATH=/.../patch-builder/build-js   C_PATH=/.../patch-builder/build-c
OUT=opl-live-data-$(date +%Y%m%d); mkdir -p "$OUT/dump"
```

**2. The patches collection.** mongodump (exact types), or mongoexport where mongodump is not at hand. Either
one; the migration reads both.

```sh
mongodump --uri="$MONGO_CONNECTION_STRING" --collection="$MONGO_COLLECTION" --out="$OUT/dump"
# or, Mongo in a container (OwlServer docker-compose.yml: container "mongo"), streamed out; inside the container
# the server is localhost: use the same URI with the host part replaced by localhost:27017
docker exec mongo mongoexport --uri='mongodb://<user:password@>localhost:27017/<db>' --collection="$MONGO_COLLECTION" > "$OUT/dump/patches.json"
# and the server's version, to report back:
mongo "$MONGO_CONNECTION_STRING" --quiet --eval 'db.version()'
```

**3. The WordPress users: id and display name only** (no e-mail, no password hash). In the WordPress root:

```sh
wp user list --fields=ID,display_name --format=json > "$OUT/wp-users.json"
# or, without wp-cli (the table prefix is $table_prefix in wp-config.php, usually wp_):
mysql --batch -u <user> -p <wordpress database> -e 'SELECT ID, display_name FROM wp_users' > "$OUT/wp-users.tsv"
```

**4. The uploads and the builds**, as archives:

```sh
tar -C "$(dirname "$PATCH_FILES_SOURCE_PATH")" -czf "$OUT/patch-files.tgz" "$(basename "$PATCH_FILES_SOURCE_PATH")"
tar -C "$SYSEX_PATH" -czf "$OUT/sysex.tgz" .
tar -C "$JS_PATH" -czf "$OUT/js.tgz" .
tar -C "$C_PATH" -czf "$OUT/c.tgz" .
# the same from inside the API container, streamed out:
docker exec api tar -C /patch-builder/build -czf - . > "$OUT/sysex.tgz"     # and so on for each path
```

(`PATCH_FILES_SOURCE_PATH` is `wp-content/uploads/patch-files` of the WordPress root; the files are there
whether or not the API sees them.)

**Report back:** where the copy is, the Mongo version, the database and collection names, `JS_BUILD_TYPE`, and
anything that differed from these commands.

## Layout

Place the copy under `$OPL_ROOT/live-data/` (or any directory; pass it with `--source`):

```
live-data/
  dump/patches.json  or  dump/<db>/patches.bson    (exactly one dump; *.metadata.json is ignored)
  wp-users.json  or  wp-users.tsv
  patch-files/<dir>/<name>                          wp-content/uploads/patch-files
  sysex/<seoName>.syx                               SYSEX_PATH (patch-builder's build/)
  js/<seoName>.min.js                               JS_PATH (build-js/)
  c/<patchId>/<seoName>.zip                         C_PATH (build-c/)
```

From the archives of the commands above:

```sh
D=$OPL_ROOT/live-data; mkdir -p "$D/sysex" "$D/js" "$D/c"
cp -R "$OUT/dump" "$D/" && cp "$OUT"/wp-users.* "$D/"
tar -C "$D" -xzf "$OUT/patch-files.tgz"
for a in sysex js c; do tar -C "$D/$a" -xzf "$OUT/$a.tgz"; done
```

`migrate/fixtures/synthetic/` has this layout.

## Running it

**Dry run, no database** (what it would do to an empty site; fast, offline):

```sh
node migrate/migrate.js --source "$OPL_ROOT/live-data" --no-mongo          # --quiet: warnings and summary only
```

**Locally, on a fresh stack, with the parity check** (a run on real data). The copy is bind-mounted
into the API container, so put it inside the worktree first:

```sh
cp -R "$OPL_ROOT/live-data" build/live-data
MIGRATE_SOURCE=build/live-data PARITY_COMPILE=5 ci/full.d/91-parity.sh
```

**The operator's subset** (the live-data subset: `$OPL_ROOT/opl-migration/`, as supplied: `mongo/dump.json`, the whole patches
collection by mongoexport; `users.tsv`, `wp_users` ID and display name without a header; `uploads/<patchId>/`, 10
of the `patch-files` directories; `builds/*.syx`, 10 SysEx builds). `test/stage-live-subset.sh` copies it into
`build/live-data/` in the layout above; `ci/full.d/92-parity-real.sh` (full gate) stages it and runs the dry run
offline, then 91-parity.sh on it (it skips when the subset is not on the host):

```sh
test/stage-live-subset.sh                                                    # -> build/live-data
node migrate/migrate.js --source build/live-data --no-mongo --quiet
ci/full.d/92-parity-real.sh
```

What it gave: 7020 patches, 1201 users (of the 70959 WordPress users, the authors and starrers),
`SUMMARY mode=dry-run changes=8229 patch=7020 user=1201 file=4 build=4 warnings=11196`; a second apply changes
nothing; parity `ok lists=1161 pages=7020/7020 sources=4 builds=4 compiled=1`. The warnings are what a subset
gives: 11194 uploaded sources whose files are not in the 10 directories (rewritten anyway; 404 on both sides),
one author id (54555) WordPress does not know, and one patch without an author. 6 of the 10 builds belong to no
patch. Of the two patches whose sources are all present, Flanjoe recompiles; wtable's `wavetable.pd` is an HTML
page saved from GitHub, not a Pd file, and is not compiled. The run found one bug, a 500 for a patch without an
author (`docs/bugfixes.md`). This validates the migration on a subset; full-site parity (every source and build) still
needs the full dump with all of `patch-files`, `build/`, `build-js/` and `build-c/`.

**The full dump** (`$OPL_ROOT/opl-migration/full/`, same layout as the subset plus `build-c/`; `92-parity-real.sh`
uses it when present): 7025 patches, `SUMMARY mode=dry-run changes=30150 patch=7025 user=1201 file=11205
build=10719 warnings=5`; a second apply changes nothing; parity `ok sanity ... sample=6810 pages=6810 sources=11205
builds=10719`, and recompiles of `02_meter` (C++), `1_LFO` (Faust) and `ElectroPiano` (SOUL) pass. The five warnings
are three sources missing from `patch-files` (404 on the live site too), one patch without an author and one author
id (54555) WordPress does not know. No migration bug turned up.

**On the new site's server** (cutover, `docs/cutover.md`), with the stack up (`deploy/up.sh`) and the copy in
`/srv/live-data`. The migration runs in the API container, so it uses the API's own database and data
directories:

```sh
run="deploy/compose.sh --env-file deploy/.env -f deploy/docker-compose.yml run --rm --no-deps -T \
  -v $PWD/migrate:/migrate:ro -v /srv/live-data:/source:ro api node /migrate/migrate.js --source /source"
$run                  # dry run: read what it would change, and the warnings
$run --apply          # write
$run                  # again: must end in SUMMARY ... changes=0
node migrate/parity.js --source /srv/live-data --base http://127.0.0.1:8080     # the web port; no --compile here
```

Options of `migrate.js`: `--dump FILE` and `--users FILE` name the files instead of the layout's;
`--mongo URL`, `--collection NAME`, `--data DIR` (or `--uploads`, `--sysex`, `--js`, `--c`) name the target
instead of the API's environment (`MONGO_CONNECTION_STRING`, `MONGO_COLLECTION`, `UPLOAD_PATH`, `SYSEX_PATH`,
`JS_PATH`, `C_PATH`). The last line of its output is
`SUMMARY mode=<dry-run|apply> changes=N patch=N user=N file=N build=N warnings=N kept=N ...`.

`parity.js` prints a `FAIL` line per difference and ends with `PARITY ok` or `PARITY FAIL <n>`.

## The synthetic fixtures

`fixtures/make-synthetic.js` writes `fixtures/synthetic/` (the comments there say which patch covers what):
every compilation type; uploads on every old host, http and https, in the patch's directory, in a `tmp-`
directory, moved after the URL was written, gone; names with spaces, parentheses, upper-case extensions,
percent-encoding, two that reduce to the same name, a URL listed twice; GitHub sources; published and unpublished;
a user who starred a patch three times, a digit-string user id, a star without a user; authors by id, by name, by
both, a string id, one WordPress does not know; a document without most fields; SysEx, web and Heavy C builds; an
orphan upload and build. `fixtures/make-bson.sh` (docker, mongo:4.4) loads it with mongoimport and writes
`fixtures/patches.bson` with mongodump. The unit tests check that the committed files are what the script writes.
