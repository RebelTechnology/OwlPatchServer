# OwlPatchLibrary

The OWL patch library: browse, preview, compile and share patches for the OWL devices, at
`patches.rebeltech.org`. It replaces the patch library pages of www.rebeltech.org, with no WordPress or PHP.

- `spa/`: the React single page app (history from OwlServer `web/owlspa`).
- `api/`: the Node API (history from OwlServer `web/api`).
- `compiler/`: the patch compiler service, built on OwlProgram.
- `deploy/`: docker compose and nginx.
- `test/`, `ci/`: checks; `ci/gate.sh quick|full`.

License: GPL-2.0, as OwlServer.
