# Test server

`bin/testserver` keeps HEAD of the main OwlPatchLibrary worktree running for the operator to try, on
`127.0.0.1:8750`, with an owner-only Amazon tunnel named `opl` (Midway sign-in, no `--allow`).

It serves the preview stack (`test/preview-stack.sh`): the built SPA, the API, the real compiler, Mongo and
a mock OIDC provider behind one front door, with six seeded and compiled patches. Everything binds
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
- Containers are `testserver-compiler` and `testserver-mongo` (no named volumes; Mongo is tmpfs).
- State, logs and pid files are in `$LOOP_ROOT/.10km/testserver` (`TESTSERVER_STATE_DIR`);
  `TESTSERVER_PORT`, `TESTSERVER_WORKTREE` and `TESTSERVER_TUNNEL_BIN` override the rest.
- Without a `tunnel` command the server still runs and a note says so.
- The gate check `ci/quick.d/52-testserver.sh` covers the script with docker, the tunnel and the stack
  stubbed; it never starts a real tunnel or uses port 8750.
