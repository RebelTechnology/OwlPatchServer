# OwlPatchServer

The OWL patch library: browse, preview, compile and share patches for the OWL
devices, at `patch.rebeltech.org`. It replaces the patch library pages of
www.rebeltech.org, with no WordPress or PHP.

- `spa/`: the React single page app (history from OwlServer `web/owlspa`).
  Its Rack page (`/rack`) uses the rack component in `spa/src/rack/` (GPL-3.0; a
  separate component with its own interface, `createRack` in `index.js`; it began as the
  rack of owl-gen-patches and is changed here from now on).
- `api/`: the Node API (history from OwlServer `web/api`).
- `compiler/`: the patch compiler service, built on OwlProgram.
- `deploy/`: docker compose and nginx.
- `test/`, `ci/`: checks; `ci/gate.sh quick|full`.

## Docs

- [docs/install.md](docs/install.md): run it locally and in production.
- [docs/contributing.md](docs/contributing.md): how to work on it, the gate, conventions.
- [docs/api.md](docs/api.md): the HTTP API.
- [docs/device-loader-interface.md](docs/device-loader-interface.md): how the app loads patches and resources onto an OWL device.
- [AGENTS.md](AGENTS.md): guidance for AI coding agents.

## License

GPL-3.0. See [LICENSE](LICENSE).

---

<sub>Created by Martin Klang. Written by [ten thousand monkeys](https://github.com/pingdynasty/10km).</sub>
