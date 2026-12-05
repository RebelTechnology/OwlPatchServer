# OwlPatchServer

The OWL patch library: browse, preview, compile and share patches for the OWL
devices, at `patch.rebeltech.org`. It replaces the patch library pages of
www.rebeltech.org, with no WordPress or PHP.

- `spa/`: the React single page app (history from OwlServer `web/owlspa`).
  Its Rack page (`/rack`) is the rack component of owl-gen-patches, vendored in
  `spa/src/vendor/owl-rack/` (GPL-3.0; `SOURCE` names the commit; refresh it with
  `spa/scripts/vendor-rack.sh <owl-gen-patches worktree>`, never by editing the copy).
- `api/`: the Node API (history from OwlServer `web/api`).
- `compiler/`: the patch compiler service, built on OwlProgram.
- `deploy/`: docker compose and nginx.
- `test/`, `ci/`: checks; `ci/gate.sh quick|full`.

## Docs

- [docs/install.md](docs/install.md): run it locally and in production.
- [docs/contributing.md](docs/contributing.md): how to work on it, the gate, conventions.
- [docs/api.md](docs/api.md): the HTTP API.
- [AGENTS.md](AGENTS.md): guidance for AI coding agents.

## License

GPL-3.0. See [LICENSE](LICENSE).

---

<sub>Created by Martin Klang. Written by [ten thousand monkeys](https://github.com/pingdynasty/10km).</sub>
