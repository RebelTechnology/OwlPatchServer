# Test server

`bin/testserver` keeps HEAD of the main OwlPatchLibrary worktree running for the operator to try, on
`127.0.0.1:8750`, with an owner-only Amazon tunnel named `opl` (Midway sign-in, no `--allow`).

It serves the preview stack (`test/preview-stack.sh`): the built SPA, the API, the real compiler, Mongo and
a mock OIDC provider behind one front door, with six seeded and compiled fixture patches and, when the
operator's live-data subset is on the host, a subset of the real patches (below). Everything binds
`127.0.0.1`; only the web port is tunnelled.

```sh
bin/testserver ensure          # bring it to "serving HEAD, tunnel connected"; ends in "ensure: OK" or "ensure: FAILED: ..."
bin/testserver ensure --safe   # scheduled jobs: only start what is missing, never restart onto a new commit
bin/testserver status          # commit served, HEAD, URL, tunnel URL; exit 1 if down or not serving HEAD
bin/testserver stop            # stop the server, its containers and the tunnel it started
```

- `ensure` exports HEAD (`git archive`) to `$LOOP_ROOT/.10km/testserver/site` and runs
  `test/testserver-serve.sh` from there, so later commits do not change what runs. It restarts when the
  served commit is not HEAD. The first start builds the SPA and the compiler image and can take minutes
  (`TESTSERVER_WAIT`, default 1200 s). A second `ensure` with nothing to do changes nothing.
- The server is three containers, each with `--restart unless-stopped`, so it keeps serving after the session that
  ran `ensure` has ended and comes back when docker restarts (`test/testserver-containers.sh`):
  `testserver-app` (mock OIDC, API and front door; published as `127.0.0.1:8750:8750`), `testserver-compiler`
  (on an `--internal` docker network, so it has no route out, reached by the app by name) and `testserver-mongo`
  (data in a bind mount, `$TESTSERVER_STATE_DIR/mongo`). No named volumes. `test/testserver-serve.sh` only
  creates them and exits; no process of the starting session is part of the server.
- When the containers exist but are stopped, `ensure` (also `--safe`) runs `docker start` on them and keeps
  the data; it rebuilds only when they are gone or HEAD moved (`ensure` without `--safe`).
- State, logs and pid files are in `$LOOP_ROOT/.10km/testserver` (`TESTSERVER_STATE_DIR`);
  `TESTSERVER_PORT`, `TESTSERVER_WORKTREE` and `TESTSERVER_TUNNEL_BIN` override the rest.
- Without a `tunnel` command the server still runs and a note says so.
- The gate check `ci/quick.d/52-testserver.sh` covers the script with docker, the tunnel and the stack
  stubbed (including the container options: the restart policy, loopback-only ports, the internal compiler network);
  it never starts a real tunnel or uses port 8750.

## In-browser compiler (issue107)

The Pd editor's Run needs `/pdlang/version.json` and `/pdlang/<commit>/pdlang.{js,wasm.gz,wasm.br}`. `bin/testserver ensure`
installs them from `scripts/build-pdlang-wasm.sh`:

- It builds the tip of the `pdlang-loop` branch (`PDLANG_REPO`, `PDLANG_BRANCH`), not the script's pin. The first build of
  a commit takes about 15 minutes and 5 GB (LLVM is reused for later commits); the build script caches the result by
  commit outside the work tree, so a commit built before installs in seconds. The log is `$TESTSERVER_STATE_DIR/pdlang-build.log`.
- The result is kept in `$TESTSERVER_STATE_DIR/pdlang` across restarts. `test/testserver-serve.sh` copies it to the
  served SPA (`spa/dist/pdlang`, which the front door serves as nginx does). `status` shows the commit as `pdlang:`.
- When the tip does not build, or `scripts/pdlang-wasm.patch` does not apply to it, `ensure` tries the next older commit
  (up to `TESTSERVER_PDLANG_TRIES`, default 5), keeps the failure in `$TESTSERVER_STATE_DIR/pdlang-bad/<commit>` so it is not
  rebuilt on every `ensure`, and says which commit is installed: "pdlang X installed: the newest pdlang-loop commit that
  builds; the tip Y does not".
- When the tip moves, the next `ensure` builds it and copies it into the running server (no restart). `ensure --safe`
  installs only when nothing is installed. `ensure` ends in FAILED when no commit could be built and none is installed;
  the server still starts, and the editor's Run says the compiler is not installed.
- Check: `ci/quick.d/56-testserver-pdlang.sh` (docker, tunnel and the build stubbed; install, no rebuild, a tip that
  does not build, a new tip, restart). `scripts/build-pdlang-wasm.sh --candidates <n>` lists the commits tried.

## Signing in through the tunnel (issue97)

`ensure` starts the tunnel first and uses its URL (read from `tunnel list`, e.g. `https://klamart-opl.c.tunnels.lab.aws.dev`)
as the server's public base: the API's `PUBLIC_BASE_URL` (so the OIDC redirect URI and the cookies), and the
mock provider's issuer and authorize URL. The API still reaches the provider on loopback: it discovers it at
`http://127.0.0.1:3001` inside the app container, and the discovery document sends it to loopback for the token,
userinfo and key requests while the issuer and the authorize URL stay public (`internalUrl` in `test/oidc/provider.js`).
Without a tunnel the base is `http://127.0.0.1:8750`. `status` shows the base in use. `ensure` restarts the server when
the base it was started with is not the tunnel's (`ensure --safe` only says so).

The sign-in page (`/oidc/authorize`) offers three test users, no password; each is a normal user of the API:

| User | wpUserId | Role | Patches |
| --- | --- | --- | --- |
| Preview Admin | 4242 | administrator | owns SineSynth and MIDItestMinMax; can edit every patch |
| Preview Author | 4243 | none | owns CppTest, FaustTest and HeavyPd |
| Preview Plain User | 4244 | none | none: can edit nothing |

The author OWL (wpUserId 4245) is not a sign-in choice; it is seeded for the author page (issue112, below). Real patches by 4242 to 4245 are not loaded, so the test users own only the fixtures. Checked with the real stack
(`GET /api/login`, the choice, the callback through the public URLs, `GET /api/me`, `PUT /api/patch/<id>`): the admin
edits any patch, the author edits its own and gets 401 on the admin's, the plain user gets 401 on any. The gate
check `ci/quick.d/55-testserver-login.sh` covers the public base and the choice with the tunnel stubbed (and
`52-testserver.sh` the tunnel URL becoming the base).

## The OWL author (issue112)

`test/preview/seed-owl-author.js` runs after the fixtures and the real patches are loaded. It makes the author OWL
(wpUserId 4245) with every profile setting: blurb, website, SoundCloud, Bandcamp, GitHub and community username (placeholder
values on `example.com`, `owl-example`) and an avatar (`spa/public/site/apple-touch-icon.png`), set through the API so its
validation applies. OWL owns the MaxiSine fixture and any real patch whose author is the name "OWL" with no WordPress id.
`/patches/authors/OWL` shows every field. Check: `ci/quick.d/57-testserver-owl-author.sh` (the API in-process, no containers).

## Web builds (issue95)

After seeding, `test/testserver-serve.sh` runs `test/preview/check-builds.js`: every patch whose `GET /patch/<id>` says it
has a web build must answer 200 for `GET /builds/<id>?format=js`, and every fixture must have one; otherwise the server
does not come up and the log names the patch. `ci/quick.d/55-testserver-builds.sh` covers it with a stub API and checks
that fixture builds already in `JS_PATH` and `SYSEX_PATH` survive the real-data load.

## Real patches

When the operator's live-data subset is present (`$PREVIEW_LIVE_SUBSET`, else `$OPL_ROOT/opl-migration`, else
`$LOOP_ROOT/opl-migration`; `PREVIEW_LIVE_SUBSET=none` turns it off), the serving script
(`preview_stack_real_patches` in `test/preview-stack.sh`) stages it with `test/stage-live-subset.sh`, chooses
patches with `test/preview/seed-real.js select`, loads them with `migrate/migrate.js --apply` (so with their real
ids, authors, tags, stars, downloads and any build the subset has) and compiles those whose sources are all
uploaded (`seed-real.js build`). Startup stays about the same: the choice is about 40 patches and few compile.
Without the subset the log says "the fixtures only" and the server has just the six fixtures; the gate check
`ci/quick.d/54-testserver-real.sh` covers that case and the selection on the synthetic migration fixtures.

The choice (deterministic; at most 60; ties go to the lower id; patches by WordPress user 4242, the id the
fixture seeder uses, are left out). On the operator's subset (7020 patches, 430 published) it gives 41 patches:
8 compilation types, 25 authors, 30 of the 34 tags, 36 published:

1. Every patch the subset has uploaded sources, a SysEx build or a web build (`build-js/<seoName>.min.js`,
   staged as `js/`, 13 patches) for. Only these can have a build or be compiled here, because the compiler has no network and the other patches' sources are on GitHub.
2. The most starred published patch of each compilation type (cpp, pd, gen, faust, heavy, maximilian, soul, and
   patches with none set).
3. The most starred published patch of each of the 12 authors with the most published patches.
4. The most starred published patch of each tag.
5. The 5 most starred and the 3 most downloaded published patches.

The web builds of the subset (`build-js/*.min.js`) are loaded into `JS_PATH`, so the API serves `format=js` and the
patch page shows the Play tab for those patches; a patch without one (wtable) shows no Play tab.

Known limits: only the four patches with a build in the subset (`000CLIP`, `000SEQER0`, `000SEQER1`,
`000_SAW_NOISE`, all private: sign in through the mock provider as an admin to see them) have a `.syx`; the other
real patches have no build, as on any copy without the builds. Flanjoe (Pd) and wtable, the two with uploaded
sources, fail to compile (the log gives the reason as a `NOTE`; wtable's `.pd` is an HTML page); a failed compile
does not stop the server. Real patch pages that load sources from GitHub need network access in the browser.
