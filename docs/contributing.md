# Contributing

Thanks for working on OwlPatchServer. This is the standalone OWL patch library
(SPA + API + compiler) that serves `patch.rebeltech.org`.

## Getting set up

See [install.md](install.md) for requirements and how to run the local
development stack and the production stack. In short: Node ≥ 26 for `spa/` and
`api/`, Docker with Compose v2 for the stacks, and a POSIX shell.

## Layout

- `spa/` — React single page app, built with Vite. Talks to `/api`.
- `api/` — Node API (Node ≥ 26, no PHP). Mongo for data, OIDC for login.
- `compiler/` — the patch compiler service, on the pinned OwlProgram image.
  Plain Node, no npm packages; it runs on the image's own Node, so avoid syntax
  newer than it accepts.
- `deploy/` — docker compose, nginx, and the `up.sh` one-command stack.
- `migrate/` — one-off data migration and parity scripts.
- `test/`, `ci/` — the checks and the gate.

## The gate — run it before you push

Every change must pass the gate. Run it from the repo root:

```sh
ci/gate.sh quick     # the fast checks (ci/quick.d/*): builds, unit tests, lint, smoke
ci/gate.sh full      # quick plus the slow ones (ci/full.d/*): OIDC, compile matrix, deploy, parity
```

Each check is a standalone executable script in `ci/quick.d/` or `ci/full.d/`,
exits non-zero on failure, and writes its log to `build/gate/<check>.log`. Add a
check as a new numbered script in the right directory; keep `quick` fast and
offline where possible, and put anything that builds images or starts the stack
in `full`.

Component tests directly:

```sh
cd api && npm ci && npm test       # vitest
cd spa && npm ci && npm test       # vitest
node --test compiler/test/unit.test.js
```

## Conventions

- **No WordPress or PHP.** The whole point of this project is to remove them;
  `ci/quick.d/13-no-wordpress.sh` and `41-api-no-wordpress.sh` enforce it. Don't
  reintroduce a WordPress dependency in the SPA or API.
- **The API owns identity.** User fields (`displayName`, `isAdmin`, `wpUserId`)
  come from the OIDC provider's claims on every login; `isAdmin` is never taken
  from client input. Don't add client-settable privilege.
- **Shell-safety with untrusted input.** Patch names and uploaded file names
  reach build commands; keep them quoted/escaped. The old unescaped
  `patch-builder.php` path is gone — don't recreate it.
- **Inclusive, plain naming.** Match the surrounding code's style; the codebase
  is small and consistent.
- **A fix gets a check.** When you fix a bug, add or extend a gate check that
  fails without the fix, and record notable fixes in [bugfixes.md](bugfixes.md).

## Commits and review

- Keep commits focused; write a message that says what changed and why.
- Make sure `ci/gate.sh full` passes before opening a change for review.
- Deploys and the WordPress→standalone cutover are documented in
  [cutover.md](cutover.md); production data lives in bind mounts under
  `DATA_DIR` and must be backed up before migrations.

## License

By contributing you agree your contributions are licensed under GPL-3.0, the
project's license (see [LICENSE](../LICENSE)).
