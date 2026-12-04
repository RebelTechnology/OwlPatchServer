# Vendored pd-editor packages

Eleven `@pd-editor/*` tarballs (`pnpm pack`), the Pd editor the SPA mounts at
`/patch/:patchSeoName/editor` (decisions D13 and D32; design in
`docs/pd-editor-route.md`). **Never edit these files by hand.** They are
produced by the pd-editor repository's `scripts/pack-for-owlps.sh <tag> <dir>`
(run in its pinned container) from a clean checkout of a tag `owlps-pack-<n>`,
and copied here with the `MANIFEST.json` the script writes (package, version,
file, sha256, and the pd-editor commit).

- `spa/package.json` pins `@pd-editor/editor` and `@pd-editor/host-owlps` by
  exact `file:` paths and lists the other ones (compiler-client, model, editor-core, host, pd-help) in `overrides`; run, run-bridge, runtime and wasm-link are direct entries (compiler-client's optional peer, and the Run mode);
  `package-lock.json` holds the integrity hashes, so installs stay offline and
  reproducible. A new pack is a new set of file names (a package whose content
  changed has a new version), the old files are deleted, and `package.json`,
  `package-lock.json` and `MANIFEST.json` change in the same commit.
- Current set: pd-editor tag `owlps-pack-13` (packed against the pinned pdlang 2fd8de492, `-fhost-gui` G3a-c): editor 0.3.1
  (Arrange as graph, number box edit, Console fixes; symbolatom, listbox and vu are Run-mode widgets), run 0.2.0 and run-bridge 0.3.0 (Run mode drives widgets by the
  `-fhost-gui` box table), runtime 0.2.2, model 0.1.3, host 1.1.0 (the pack check accepts any host 1.x, D25),
  compiler-client 0.3.2, host-owlps 0.1.5, editor-core 0.1.5, pd-help 0.1.2 (with its `data/`) and wasm-link 0.1.2 (the
  last six with no source change: every tarball pins its `@pd-editor` dependencies exactly). The set keeps pdlang host ABI 2
  (`owlps-pack-6`) plus help and folders (`owlps-pack-7`). The runtime and the run bridge address a patch's widgets by box
  index (the box table), so this set needs the in-browser pdlang of `MANIFEST.json`'s pd-editor commit (its
  `testdata/precompiled/manifest.json` `pdlang_commit`, 2fd8de492 since `owlps-pack-12`).
- The packages ship TypeScript sources; Vite compiles them. React stays the
  SPA's own (18): the editor's peer range is `^18.3.0 || ^19.0.0`.
