# AGENTS.md

Guidance for AI coding agents working in OwlPatchServer.

**Read [docs/contributing.md](docs/contributing.md) before starting.** It is the
authoritative guide — setup, project layout, the gate, and the project's
conventions — and it applies to you in full. [README.md](README.md) is the
overview; [docs/install.md](docs/install.md) runs the stacks;
[docs/api.md](docs/api.md) is the API contract. This file does not restate them.

Two things that matter most for an agent:

- **Make the gate pass before you call a change done** (`ci/gate.sh quick|full`
  — see contributing.md). A dropped or failing check means the change is not
  done. Don't report success without it.
- **Treat the live site and its data as production.** Deploys and the cutover
  are in [docs/cutover.md](docs/cutover.md); don't run destructive commands
  against the running stack or the bind-mounted data under `DATA_DIR`.
