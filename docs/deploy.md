# Deploying to the live site

How a commit of `main` gets to `patch.rebeltech.org`, as a runbook today and as the stages a pipeline would
automate. The data side of the upgrade (what changes, why nothing is converted, the rollback) is
[upgrade.md](upgrade.md); this document wraps it in the release mechanics and adds the scripts.

## The deployment this is written for

| | |
|---|---|
| Live now | `b7e65c0` (19 Nov, "Merge cycle11-worker3-n59t5voi"); possibly with c3db949 (`client_secret_post`) applied by hand, since sign-in on rebeltech.org needs it |
| Target | `main` (`3071938` and later): 266 commits, 560 files |
| Host | Debian 13, x86_64, Docker + Compose v2, Caddy terminating TLS in front of `web` on `127.0.0.1:8080` (the 19 November cutover runbook, `git show 9e79f9f:docs/cutover.md`, "Host bring-up") |
| Code transport | copied to the host (no git there); may become `git pull` from GitHub later |

### What the release brings

User-facing: the Rack page; the Play tab (mini player, keyboard, meters, A/B compare, share links, Works/Fails run
reports); the Pd editor with in-browser Run; OWL3 builds next to OWL2; collections; author pages and profiles;
device pages and *My devices*; patch licence, GitHub link, forks; publish validation. Operational: a second compiler
service, a background build queue (off by default), admin stats.

### What the deployment needs

| Item | Change | Where it is handled |
|---|---|---|
| Toolchain images | Two local images pinned **by id** in `compiler/image.conf` (`owlprogram-local:v24.2-hvccfix-owl2`/`-owl3`, OwlProgram v24.2 plus the hvcc c2owl fix). In no registry. | By hand before the deploy: `docker save` on a host that has them, `docker load` on the live host ([upgrade.md](upgrade.md), step 1). `upgrade.sh` refuses to start without them. |
| Services | New `compiler-owl3`. `web` mounts `DATA_DIR/pdlang` read-only. Optional `pdlang` profile. | `compose up --build` |
| Env file | New required keys per platform (`OWLPROGRAM_IMAGE_OWL2/3`, `_FROM_`, `_COMMIT_`, `COMPILER_IMAGE_OWL2/3`), optional build-queue keys; `OWLPROGRAM_IMAGE` and `COMPILER_IMAGE` removed. | `deploy/upgrade-env.sh`, keeps every existing value |
| Database | New collections `builds`, `collections`, `counters`, `devices`, `runs` and their indexes, created by the API at start. No document is rewritten. | Nothing to run; `migrate/upgrade-check.js` proves it |
| Files | The API also writes `avatars/`, `collection-media/` and preview recordings below `DATA_DIR/patch-files`. | Already writable by the API's user |
| Rule | At most `UPLOAD_MAX_FILES` (20) source files per patch: 20 live patches have more and cannot be saved until trimmed ([upgrade.md](upgrade.md), "Patches over the file limit"). | Decide before the deploy whether to raise it: `UPLOAD_MAX_FILES=100` in the env file covers every live patch |
| SPA build | New npm dependencies: `markdown-it` and the vendored `@pd-editor/*` tarballs (`spa/vendor/pd-editor`, in the repo). `pd-fileutils` still comes from `github.com/goozo/pd-fileutils/tarball/master` with a lockfile hash: if that branch moves, `npm ci` in the web image fails. | Build network: npm registry, GitHub. Vendoring `pd-fileutils` would remove the risk |
| Web image build | Downloads the nginx sources (nginx.org) and ngx_brotli (codeload.github.com), sha256-checked, for the brotli module. | Build network |
| In-browser compiler | `pdlang.wasm` is not in the repository or image; without it the editor's Run says it is not installed. | Optional, by hand after the deploy ([install.md](install.md), "Installing the in-browser compiler") |
| Disk | Two toolchain images (several GB), two compiler images, new web/api images, the kept rollback images. The host has 20 GB. | `upgrade.sh` requires `MIN_FREE_GB` (10) free; `docker image prune -f` beforehand |
| Exposure | Unchanged: only `web` publishes, on `WEB_BIND` (`127.0.0.1`); Mongo and the compilers are on internal networks. | `upgrade.sh` checks it after the containers are replaced |

## Release layout on the host

Each release is a directory of its own and nothing is overwritten in place. That gives the rollback a complete old
tree and leaves no stray files from earlier releases:

```
/opt/opl/
  releases/<commit>/      one per release, from deploy/ship.sh (git archive + RELEASE)
  data/                   DATA_DIR: never inside a release
<the env file>            the running stack's; for the first deploy, deploy/.env of the checkout it was started from
<env file>.release        the commit that is live (written by upgrade.sh)
~/opl-backups/<time>-<commit>/   one per --apply: mongodump, env file, logs, upgrade-check results
```

Compose finds the running stack by `COMPOSE_PROJECT_NAME` in the env file, so a release started from another
directory takes over the same containers and volumes. The env file stays where it is. Later it can move to
`/opt/opl/env`, beside the releases.

The first deploy is the move to this layout. The current checkout (`b7e65c0`) stays where it is as the rollback
target, along with its `deploy/.env`. If `DATA_DIR` is that checkout's `deploy/data`, leave it there and do not
delete that checkout.

## Runbook

### 0. Before the window (dev machine)

1. `ci/gate.sh full` on the commit, on a machine with the toolchain images and the live dump
   (`$OPL_ROOT/opl-migration-full`). `95-upgrade` rehearses this exact upgrade from `b7e65c0` on a copy of the live
   data, including the rollback. A skipped `95-upgrade` (no dump) means the rehearsal did not happen.
2. Transfer the toolchain images if the live host lacks them (upgrade.md step 1). This can be done days ahead.
3. Look at the live tree for hand edits that are not in `b7e65c0`. Copy it back first, or use rsync's checksum
   dry run against a `git archive b7e65c0` unpacked locally. Each one must be in `main` or carried over by hand.
   c3db949 is the one expected.

### 1. Ship (dev machine)

```sh
deploy/ship.sh --commit main <host> /opt/opl          # --dry-run first to see what it would do
```

### 2. Check (host, changes nothing)

```sh
cd /opt/opl/releases/<commit>
deploy/upgrade.sh --env-file <env file>
```

It checks the env file (exists, mode 600), `DATA_DIR` (absolute, exists, outside the release), docker and compose,
both toolchain images, free disk, that the stack is running, and prints the recorded live release. Fix anything it
lists, then run it again.

### 3. Apply (host, a few minutes of downtime at step 5/7)

```sh
deploy/upgrade.sh --env-file <env file> --apply
```

In order, and stopping at the first failure:

1. `mongodump` and a copy of the env file to the backup directory; the running `web` and `api` images are tagged
   `<project>-web:rollback` and `-api:rollback`. Nothing has changed yet.
2. `upgrade-env.sh` (old file kept as `<env file>.before-upgrade`).
3. `compose build`. The site stays up.
4. `upgrade-check.js --save`: counts and digests of patches and users.
5. `compose up -d --build --remove-orphans --wait`. This is the downtime.
6. `upgrade-check.js --compare`: the same documents, every index present, every patch readable.
7. `/` and `/api/me` answer 200 and `/api/patches` lists the same count, all on `127.0.0.1:WEB_PORT`. Only `web`
   publishes a port, on `WEB_BIND`.

On success it writes `<env file>.release`. On failure it prints the rollback command and the backup directory.

### 4. Verify by hand (public URL)

```sh
curl -fsS -o /dev/null -w '%{http_code}\n' https://patch.rebeltech.org/              # 200
curl -fsS https://patch.rebeltech.org/api/patches | head -c 40                       # {"count":<same>
curl -fsS -o /dev/null -w '%{http_code}\n' "https://patch.rebeltech.org/api/builds/<published id>?format=sysex"   # 200
```

In a browser, sign in with WordPress, open a patch's About, Play and Code tabs, compile a patch for OWL2 and for
OWL3, and open the Rack page. Sign-in is the check `upgrade.sh` cannot do: it needs WordPress and a real account.

### 5. Rollback

```sh
cd /opt/opl/releases/<commit>
deploy/upgrade.sh --env-file <env file> --rollback <the old release or checkout directory>
```

It stops the stack, restores `<env file>.before-upgrade`, puts back the kept `web`/`api` images and starts the old
compose file on them, without a build. The old compiler image (`opl-compiler:0.1.0`) is still on the host. The
database is not restored, and the old code ignores what the new code added ([upgrade.md](upgrade.md), "Rollback",
also for restoring the dump when that is wanted).

The kept images matter because the old and new compose files both name the images `<project>-web:latest` and
`-api:latest`. A plain `up -d` from the old tree would start the new code again.

### 6. Afterwards

- Optional: install `pdlang.wasm` ([install.md](install.md)), turn on `BACKGROUND_BUILDS=1` to build the missing OWL3
  builds overnight, or `ON_DEMAND_BUILDS=1` to build them when a signed-in user asks ([api.md](api.md), "Build queue"), and grant `isEditor` to collection editors
  ([upgrade.md](upgrade.md)).
- After a week, remove the backup, `<env file>.before-upgrade`, the `:rollback` images and the old release directory.
  Then run `docker image prune -f`.

## Automating it

The scripts are the automation boundary. A pipeline calls them in the same order and adds no logic of its own:

| Stage | Command | Gate to the next stage |
|---|---|---|
| Build & test | `ci/gate.sh full` on the commit, on the runner with the toolchain images and the live dump | every check passes, and `95-upgrade` did not skip |
| Ship | `deploy/ship.sh --commit <sha> <host> /opt/opl` | exits 0 |
| Preflight | `ssh <host> /opt/opl/releases/<sha>/deploy/upgrade.sh --env-file <env>` | exits 0 |
| Approval | manual for now (production) | an operator says go |
| Apply | `ssh <host> .../upgrade.sh --env-file <env> --apply` | exits 0. Otherwise run `--rollback` automatically, or page |
| Public smoke | the curls of step 4 against `https://patch.rebeltech.org` | 200s, same count |
| Bake | watch errors for a day | then the clean-up of step 6 |

Not yet automated, in order of value:

1. **The live release is not recorded on the host before this deploy.** `upgrade.sh` writes `<env file>.release`
   from now on. A label on the images (`org.opencontainers.image.revision`) would also show it in `docker inspect`.
2. **Toolchain images.** They are pinned by id and in no registry, so the transfer is by hand. A private registry
   (e.g. GHCR, private) would let the host pull them by digest. `compiler/image.conf` would then pin a digest
   instead of an id.
3. **Images are built on the production host.** That needs the build network and disk at deploy time, and npm or
   GitHub being unreachable stops a deploy at step 3, while the site is still up. Building `web` and `api` in CI,
   pushing them by digest and pinning them in the env file would make the host pull only. The rollback would then
   be a digest swap.
4. **`pd-fileutils` from a moving GitHub branch.** Vendor its tarball like `@pd-editor/*`.
5. **Sign-in check.** An end-to-end WordPress sign-in needs a test account on rebeltech.org. Without one, it stays
   manual.
6. **Transport.** If the host later runs `git pull` from GitHub, `ship.sh` becomes `git fetch && git worktree add
   releases/<sha> <sha>` on the host, and the rest is unchanged. GitHub's `main` must then be the deployed history.
   It is not today: local `main` is 254 commits ahead of `origin/main`, and `origin/main` has a comment-only
   "Public release" commit (`7f4aa1b`) that `main` lacks.

## Checks

`ci/quick.d/55-deploy-scripts.sh` (offline, docker/curl/ssh stubbed) covers `ship.sh` (contents, RELEASE, no
overwrite, unsafe names) and `upgrade.sh`: the check mode changes nothing; it refuses a missing toolchain image and a
`DATA_DIR` inside the release; `--apply` runs its steps in order and stops without recording on a failed data check
or extra published ports; `--rollback` restores the env file and the kept images without a build.
`ci/full.d/95-upgrade.sh` runs the real upgrade and rollback on the live dump.
