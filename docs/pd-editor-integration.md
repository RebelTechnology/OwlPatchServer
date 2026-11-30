# pd-editor integration (design note)

What OwlPatchServer needs so the pd-editor (the loop's `feature/pd-editor`
work, milestone M2) can open, save and compile Pd patches from the library.
This is a survey of the current code, not an implementation. The requirements
come from pd-editor's `packages/host/docs/v1-review.md`.

Status (cycle 8): sections 1 to 4 are implemented, and list summaries carry
the computed `compilationType`; `docs/api.md` is the contract. Sections 1 to 3
are as described below. Section 4 took the Express variant (pd-editor decision
D30): `GET /api/compile/health` and `POST /api/compile/compile` in the API
(`api/routes/compile.js`, `PDLANG_COMPILER_URL`), with no nginx, `/me` or auth
change; see "Implemented" at the end of section 4.

Policy: OwlPatchServer changes stay small (D14, a default since D27). A
database schema change or a login change needs an escalation to the operator
first (C4). None of the four changes below needs either.

"Schema" here means what MongoDB stores. MongoDB has no collection validator in
this repo: the stored shape of a patch is enforced in code, in
`api/lib/patch-field-validators.js` and `api/lib/patch.js`. Adding a value to a
validator list or computing a value on read is a code change, not a schema
change.

## 1. A `pdlang` compilation type

The patch records which toolchain builds it in `compilationType`.

Files:

- `api/lib/patch-field-validators.js`: add `pdlang` to `validTypes` of
  `compilationType`.
- `api/lib/patch-build.js`: `compilationTypeOf` does not know `pdlang`. A
  stored `pdlang` would fall through to the main file's extension and come out
  as `pd` (a Heavy build). It must return `pdlang` for a stored `pdlang`.
- `api/routes/builds.js` (`PUT /builds/:id`): until the compiler service can
  build a device SysEx from pdlang output (`compiler/src/types.js` has no
  `pdlang` entry), answer a clear `400`/`501` for the type instead of calling
  the compiler. `GET /builds/:id` is unaffected.
- `spa/src/components/CompilationTypeSelector/CompilationTypeSelector.js`
  (`allCompilationTypes`, the extension switch) and its spec: show the type,
  and do not offer the device build for it (D16 keeps device features in the
  SPA's flow).
- `docs/api.md`: the type list.
- Tests: `api/test/patches-write.test.js` (create and update with the type),
  `api/test/compile.test.js` (the build route's answer for it).

Schema change: no (a stored string field gets a new allowed value). Login
change: no.

## 2. Per-file conditional save with strong content-hash ETags

Today `POST /patch/:id/files` (multipart, owner or admin) overwrites a file of
the same name with no precondition, and `GET /patch/:id/files/:name` uses
`res.sendFile`, whose ETag is weak and derived from size and mtime. Weak ETags
never match under `If-Match`.

Change:

- `GET /patch/:id/files/:name` sets `ETag: "<sha256 of the bytes>"` (strong)
  and honours `If-None-Match`.
- New `PUT /patch/:id/files/:name`, raw body (not multipart), owner or admin
  (`canEdit`, as the POST), `X-Requested-With` (the existing CSRF guard in
  `api/app.js`): `If-Match: "<etag>"` replaces, `If-None-Match: *` creates. A
  failed precondition answers `412` with the current `ETag`; success answers
  `200`/`201` with the new `ETag`. No precondition answers `428`, so the editor
  cannot overwrite without one.

Files:

- `api/routes/patch.js`: the `GET` handler (hash the file, set the header
  before `sendFile` or send the buffer) and the new `PUT` route.
- `api/lib/patch-files.js`: a `fileHash(dir, name)` helper and a
  `writeFileIfMatch(dir, name, buffer, precondition)` that reuses `checkFile`
  (extension, size, name rules), writes to a temporary name and renames, so a
  reader never sees half a file. The compare and the rename run under a
  per-file in-process lock: the API is one Node process (`api/bin/www`,
  one `api` service in `deploy/docker-compose.yml`), so a lock in memory is
  enough. Running several API processes later would need a lock file instead.
- `api/app.js`: the raw body parser for that route only, with the existing
  file size limit.
- `docs/api.md`, `api/test/stars-sources-builds.test.js` or a new
  `api/test/files-etag.test.js`.

Schema change: no. The tag is computed from the file on disk on every read and
write; nothing new is stored. (A stored per-file version or a patch revision
would be a schema change; the content hash makes it unnecessary.) Login
change: no.

## 3. Server-side add of a new file

A patch lists its files in `github` (URL paths
`/api/patch/<id>/files/<name>`; the first entry is the main file). Today the
SPA uploads a file and then `PUT`s the whole patch with the new `github` list.
`PUT /patch/:id` replaces every field with no concurrency check, so the editor
would overwrite a concurrent metadata edit (description, tags, published) in
the SPA's form.

Change: when the conditional `PUT` of section 2 creates a file
(`If-None-Match: *`), the same request appends its URL path to `github` with
a single MongoDB `$addToSet` (append at the end, so the main file stays first).
The editor never sends the whole patch.

Files:

- `api/models/patch.js`: an `addFile(_id, urlPath)` method
  (`findOneAndUpdate` with `$addToSet: { github: urlPath }`), like the existing
  `addStar`.
- `api/routes/patch.js`: call it from the new `PUT` after the file is written;
  if the update fails, remove the new file so disk and `github` agree.
- `api/lib/patch-field-validators.js`: unchanged; the URL form is already the
  accepted one (`patchFiles.urlPath`).
- The upload limit `config.uploads.maxFiles` (`api/lib/config.js`, used by
  `api/lib/patch-files.js`) should also bound the `github` list here.

Schema change: no (`github` stays the same string array). Login change: no.

Not included: folders in file names (`lib/voice.pd`). `NAME_PATTERN` in
`api/lib/patch-files.js` and the `github` validator allow flat names only.
Allowing `/` is an API change (nested directories, wider validator, traversal
checks) but no schema change; v1-review.md recommends it and it is a decision
for a later task.

## 4. A compile proxy route with its session check

The editor compiles in the browser through pdlang's compile service (wasm
output, sound in the browser). That service has no CORS and no authentication
and listens on 127.0.0.1, so the browser needs a same-origin route, open only
to signed-in users so the site does not offer a free public compile service.
This is not the device build (`PUT /builds/:id`, the OwlProgram compiler in
`compiler/`).

Change: an nginx location, for example `/compile/`, in front of the pdlang
compile service, with `auth_request` on the existing `GET /api/me`. `/me`
answers `200` with `{ loggedIn: false }` for anonymous callers, and nginx's
`auth_request` only looks at the status, so the check needs a status that
fails: either a small `GET /me/required` (or `GET /me?require=1`) that answers
`401` without a session, or the proxy in the API (an Express route that checks
`res.locals.authenticated` and forwards to `COMPILER_URL`-style config). The
nginx route keeps large wasm answers out of Node; the Express route is easier
to test in `api/test`. Either way it uses the existing session cookie.

Files:

- `deploy/nginx/default.conf`: the location, `auth_request`, an internal
  location for the check, body size and time-out limits matching the compile
  service.
- `api/routes/auth.js`: the `401`-on-anonymous variant of `/me`.
- `deploy/docker-compose.yml`, `deploy/docker-compose.dev.yml`: the pdlang
  compile service on the stack's network (not published), and its image.
- `api/lib/config.js` only if the proxy lives in the API.
- `ci/quick.d/51-deploy-lint.sh` covers the nginx config; a new full check
  should compile through the proxy signed in (fake OIDC, D18) and get `401`
  signed out.

Schema change: no. Login change: no. The session cookie and its check are
reused; no new login method, provider, claim, token or CSRF token. A
different authentication for the proxy (an API token, a second provider)
would be a login change and need an escalation (C4). Publishing the compile
service without a session check would be a deployment decision for the
operator (D9).

Implemented (cycle 8, D30): the Express route, mounted at `/compile` in the API
before the body parsers, so the browser reaches `/api/compile/health` and
`/api/compile/compile` through the existing `/api/` proxies (nginx: 10 MB
bodies, 300 s; `test/preview-frontdoor.js` passes everything through; neither
changed). It answers `401` without a session (`res.locals.authenticated` from
the existing `loadSession`), keeps the `X-Requested-With` guard on `POST`,
forwards only the body and its content type to `PDLANG_COMPILER_URL` (unset:
`503`), and passes the service's status, body and a few headers back; its own
errors are `413`, `502`, `503`, `504` (`docs/api.md`, "Compile proxy"). Health
is signed-in only too. The compose files run the service as `pdlang-compiler`
under the `pdlang` profile with an operator-provided image
(`PDLANG_COMPILER_IMAGE`), in the API container's network namespace because
the service listens on 127.0.0.1 only (`deploy/README.md`). The files touched
are `api/routes/compile.js`, `api/app.js`, `api/lib/config.js`, the two
compose files, `ci/quick.d/51-deploy-lint.sh`, `api/test/compile-proxy.test.js`
and `ci/full.d/75-compile-proxy.sh` with `test/compile-proxy/`. The
`deploy/nginx/default.conf` and `api/routes/auth.js` changes listed above were
not needed.

## Summary

| Change | Files | Schema | Login |
|---|---|---|---|
| `pdlang` compilation type | patch-field-validators.js, patch-build.js, routes/builds.js, CompilationTypeSelector, docs/api.md, tests | no | no |
| Per-file conditional save, strong ETags | routes/patch.js, lib/patch-files.js, app.js, docs/api.md, tests | no | no |
| Server-side add of a new file | models/patch.js, routes/patch.js | no | no |
| Compile proxy and its session check | routes/compile.js, app.js, lib/config.js, deploy compose files, gate checks | no | no |
