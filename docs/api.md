# API contract

What the patch library API does, as the SPA (`spa/src/actions`, `spa/src/containers`) uses it. Sign-in is OpenID
Connect with a session cookie; WordPress takes no part in the API any more. Everything under "Endpoints" is
pinned by the Vitest tests in `api/test/`; a test name usually matches a sentence here. "Policy" records
the security policy decisions (who may set an author, which fields a user may set, who sees unpublished patches)
and how the API behaves now.

The API is `api/` (Express, MongoDB through monk). It is served under `/api` on the site (the reverse proxy strips
the prefix, `ProxyPass http://localhost:3000/` in `OwlServer/web/apache`: the SPA calls `/api/patches/`, the app routes `/patches`). `API_END_POINT` in `spa/src/constants.js`
is `//<host>/api`.

## Conventions

- JSON in, JSON out, except build downloads and source files (`GET` and `PUT /patch/:id/files/:name`). CORS is open (`Access-Control-Allow-Origin: *`).
- Request bodies: JSON or URL-encoded form, at most 100 kB (body-parser's default); larger gives `413`.
  Malformed JSON gives `400`. `PUT /patch/:id/files/:name` takes raw bytes instead, up to the upload limit, and
  `POST /compile/compile` raw bytes up to `PDLANG_COMPILER_MAX_BODY` (the compile proxy, below).
- Ids: a patch `_id` is a 24-character hex string (a MongoDB ObjectId).
- Every error from a route is `{ "success": false, "status": <http status>, "message": "…" }`, with the same
  HTTP status. Errors that are marked public carry extra fields (see validation errors). Anything not marked
  public is reported as `500` with `"message": "Internal error."`.
- Errors that do not come from a route (unknown path, body parser errors) are `{ "message": "…", "error": {} }`
  with no `success`; an unknown path is `404 {"message": "Not Found", "error": {}}`.
- The SPA tests `response.status >= 400` on the JSON body, not only on the HTTP status, so errors must keep
  `status` in the body.
- **State-changing requests need the header `X-Requested-With`** (any non-empty value, for example
  `XMLHttpRequest`): every `POST`, `PUT` and `DELETE`, also the anonymous ones and the multipart uploads, answers
  `403 { success: false, status: 403, message: "Missing X-Requested-With header." }` without it. `GET`, `HEAD` and
  `OPTIONS` never need it. With `SameSite=Lax` cookies this is the CSRF protection: a page on another site cannot add
  the header to a request that carries the user's cookie. **The SPA's `fetch` wrapper must add it to every non-GET
  request** (`headers: { 'X-Requested-With': 'XMLHttpRequest' }`) and use `credentials: 'same-origin'`.
- The API is under `/api` on the site: the paths in this document are the API's own (`/patches`); on the site they
  are `/api/patches`. The login and callback URLs below are written with `/api` where they appear in a browser.

### Authentication

A user signs in with an OpenID Connect provider: **WordPress** (the site's own, the usual way) or **Google**. The
result is a session, and the session is the only way to be authenticated: no API key, no token, no WordPress
cookie. A request without a valid session is anonymous.

- **Session cookie** `opl_session`: a random opaque id, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, `Max-Age` the
  idle time. The server keeps only a keyed hash of the id, in the `sessions` collection, with the user and the time
  of last use; a session unused for `SESSION_IDLE_SECONDS` (7 days) ends (and Mongo's TTL index removes it). Using the
  session renews it. Every login makes a new session id; one that came with the login request is ended.
- **Users** (`users` collection): `{ _id, wpUserId, displayName, isAdmin, identities: [{ provider, subject }],
  createdAt, blurb?, website?, avatar? }`. `wpUserId` is the number that `author.wordpressId` and `starList.userId` hold.
  - A **WordPress** login matches the user whose `wpUserId` is the `wp_user_id` claim (the migrated users have
    `identities: []`; the identity is added at the first login), or creates one with that id. A user that exists
    through another provider or another WordPress subject is not matched: the login fails.
  - A **Google** login matches by `(google, sub)`, or creates a user with a new `wpUserId` one above the largest
    `wpUserId` in use anywhere (users, `author.wordpressId`, `starList.userId`); the unique index on `wpUserId`
    makes concurrent first logins retry. Google users are never administrators, and are not linked to a WordPress
    user by e-mail address.
  - `displayName` is updated from the claims at every login, and `isAdmin` too (WordPress: the claim `wp_admin` is
    true, or the `roles` claim contains `administrator`; both claim names are settings). **`isAdmin` comes from the
    provider's claims only, never from the client.** A change applies to the next request, not the next login,
    when it is made in `users`.
  - Claim names (WordPress provider, `OIDC_WORDPRESS_CLAIM_*`): `wp_user_id` (required, positive integer), `name`
    (display name), `wp_admin`. The WordPress side must issue them.
- "Admin" below is a user with `isAdmin`. "Owner" of a patch is the user whose `wpUserId` equals the patch's
  `author.wordpressId`.

#### `GET /api/login?provider=<wordpress|google>&returnTo=<path>`

Starts the authorisation code flow with PKCE (`S256`), `state` and `nonce`: `302` to the provider. `returnTo` is where
the browser goes afterwards: a path on this site (one slash, then not `/` or `\`; no control characters), else `/`.
`400 "Unknown provider."` for a provider that is not configured. `502` when the provider cannot be reached. The
SPA's `login` route is a chooser page that links here.

#### `GET /api/login/callback`

The redirect URI to register with each provider: `<PUBLIC_BASE_URL>/api/login/callback`. Checks the `state` against
the one stored on the server and the login cookie of the same browser (one use, ten minutes), exchanges the code,
checks the ID token, signs the user in and answers `302` to `returnTo`, with the session cookie.
Any failure answers `302 /login?error=<reason>` (the SPA's chooser page) and no session: `denied` (the user or the
provider refused), `invalid_state` (unknown, replayed, expired or another browser's state), `failed` (anything else,
for example a missing `wp_user_id` claim).

#### `POST /api/logout`

Ends the session and clears the cookie: `204`, also when there was none. Needs `X-Requested-With`.

#### `GET /api/me`

`200 { loggedIn: false }`, or `200 { loggedIn: true, id, wpUserId, displayName, isAdmin, isEditor, blurb?, website?, avatarUrl? }`
(`isEditor` is true for an editor, who may manage collections; `id` is the user's `_id` as a string; the last three are the author profile, present when set). Never cached (`Cache-Control: no-store`). It replaces `admin-ajax.php?action=owl-get-current-user-info`: the
SPA's `currentUser.ID` is `wpUserId` (the author id and the star `userId`), `display_name` is `displayName`, `isAdmin`
and `loggedIn` keep their meaning.

## Data

### Patch

Stored fields (anything else is dropped on create and update, see `api/lib/patch-field-validators.js`):

| Field | Type | Rules |
| --- | --- | --- |
| `_id` | string | 24 hex characters. Required in the body of `PUT`; removed on create. |
| `name` | string | 1 to 255 characters after trimming. Unique, ignoring case, across patches and their `seoName`s. Generated as `untitled-<hex>` on create when missing. |
| `seoName` | string | Derived: every run of characters other than `A-Za-z0-9` in `name` becomes `_`. Also unique, ignoring case. The client cannot choose it. |
| `author` | object | Required. `{ wordpressId: <positive int> }` or `{ name: <1 to 255 chars> }`. Set by the server, see create and update. |
| `description`, `instructions` | string | At most 1023 characters, trimmed. Required when `published` is truthy. |
| `compilationType` | string | `cpp` (default), `faust`, `pd`, `heavy`, `gen`, `soul`, `maximilian`, `pdlang` (case-insensitive check, stored as sent). `pdlang` is a Pd patch for the pdlang compiler, built by the pd-editor in the browser; it has no device build yet (`PUT /builds/:id` answers `501`). |
| `inputs`, `outputs` | integer | 0, 1 or 2 (default 0). |
| `parameters` | array | Items `{ id: number, name: string 1–255, io: 'input'\|'output', type: 'bool'\|'float' }`; other properties dropped. Default: A, B, C, D, Exp (float inputs 0–4) and Pushbutton (bool input 80). |
| `tags` | array of string | Trimmed. |
| `soundcloud` | array of string | Each `http(s)://[www.]soundcloud.com/<user>/<track>`. |
| `github` | array of string | Source file URLs (the name is historical). Each is a GitHub blob URL (`https://github.com/<o>/<r>/blob/<branch>/<path>`), or a file stored by this API: the path `/api/patch/<patchId>/files/<name>` (or `.../patch/tmp-<32 hex>/files/<name>`, a file uploaded before the patch was saved), alone or on a RebelTech host, where `<name>` follows the file name rule (see "File names": `lib/voice.pd` is a legal entry, `lib/../voice.pd` or `lib%2Fvoice.pd` is not). The old form `<host>/wp-content/uploads/patch-files/<dir>/<file>` is still accepted until the migration rewrites the stored URLs. Other hosts, protocols and paths are refused. |
| `githubUrl` | string | Optional link to the patch on GitHub (a repository, page, file or issue): `https://` on `github.com` or `www.github.com`, at most 255 characters. Not `github`, which lists source files. Empty, `null` or absent means none (the field is not stored). A bad value is `400 { type: "not_valid", field: "githubUrl", message }`. Edited by whoever can edit the patch (owner or administrator); not copied to a fork. |
| `originalAuthor` | string | Optional name of whoever wrote the patch first, for ports of other people's work. Plain text, trimmed, at most 100 characters, no control characters, `<` or `>`. Empty or absent means none (the field is not stored); `null` and other types are refused. A bad value is `400 { type: "not_valid", field: "originalAuthor", message }`. Edited by whoever can edit the patch (owner or administrator) on the create and edit page; copied to a fork. Shown on the patch page only when set. |
| `cycles`, `bytes` | integer ≥ 0 | Must already be integers (no rounding). |
| `creationTimeUtc` | integer | Milliseconds since the epoch. |
| `licence` | string | At most 100 characters, trimmed; free form. An SPDX identifier when one fits (`GPL-3.0-only`, `MIT`, `CC-BY-SA-4.0`, ...), as the licence-analysis tool proposes. **A new patch (`POST /patches`) with no `licence` gets `GPL-3.0-only`** (GPL v3, the project's licence); an empty string means "not specified". An existing patch with no licence keeps none: neither `PUT` nor reading adds one, and the SPA shows "not specified". See "Patch licence". |
| `published` | boolean | `'0'` and anything falsy → false, other values → true. |
| `downloadCount` | integer ≥ 0 | Incremented by SysEx downloads. |
| `starList` | array | `[{ userId: <wpUserId>, timeStamp: <ms> }]`. |

Responses for a single patch add, computed on read (not stored):

- `author.name`: the `displayName` of the user whose `wpUserId` is `author.wordpressId`, when there is one (read from the `users` collection; nothing external is called).
- `author.blurb`, `author.website`, `author.avatarUrl`: the author's profile (see "Author profile"), those that are set. Never stored in the patch; a `PUT` drops them.
- `sysExAvailable`, `jsAvailable`, `cAvailable` (booleans) and, when true, `sysExLastUpdated`, `jsLastUpdated`,
  `cLastUpdated` (dates): which builds exist on disk (`sysEx*` is the OWL2 build).
- `builds`: per platform (`OWL2`, `OWL3`) that has a SysEx build on disk, the last good build with its compiler:
  `{ compiledAt, compilerImage, compilerCommit, compiler }`, where `compilerImage` is the pinned OwlProgram image
  (`ghcr.io/rebeltechnology/owlprogram:v24.1-owl2@sha256:…`), `compilerCommit` the OwlProgram commit it was built from
  and `compiler` a label for it (`"OwlProgram v24.1"`, or `"OwlProgram <commit>"` for an image without a version
  tag). An `OWL2` build with no build record (every build made before the platforms existed) is shown as made with
  the old pinned image (`compiler/image.conf`, `LEGACY_OWL2_*`), `compiledAt` the file's time, plus `legacy: true`;
  nothing is written for it. Anyone sees `builds`.
- `buildFailures`: **only for the patch's author or an admin** (anyone else never gets the field). Per platform whose
  latest compile failed after its last good build: `{ failedAt, compilerImage, log, compiler }`, `log` the
  compiler's stdout and stderr (the last 64 kB). `{}` when nothing failed.
- `previewAudioUrl`: when the author kept a recording as the patch's preview, the URL path it is served from,
  `/api/patch/<id>/preview-audio?v=<version>`; absent otherwise. The stored `previewAudio` record is never returned.

A **summary** (list entries) has only `_id, name, author.name, author.url, author.wordpressId, tags, seoName,
creationTimeUtc, published, description, downloadCount, starList` and `compilationType`. In a list `author.name` is
the stored name, so a WordPress author appears with `wordpressId` only; the SPA resolves names through `/authors`.
The summary's `compilationType` is computed on read, the type `PUT /builds/:id` builds with: a stored `gen`,
`maximilian`, `heavy`, `faust`, `pd`, `soul` or `pdlang`, otherwise the main file's extension (the first `github`
entry: `.dsp` `faust`, `.pd` `pd`, `.soul`/`.soulpatch` `soul`, anything else, or no file, `cpp`). So a client tells a
Pd patch (`pd`, `heavy` or `pdlang`) from the others without opening each; the `github` list is not in a summary.

### Validation errors

A failed field check is `400` with the public error fields:

```json
{ "success": false, "status": 400, "type": "not_valid", "field": "name", "message": "…", "index": 1 }
```

`type` is `not_valid` (bad value) or `field_required`. `index` is present for list fields (`github`, `tags`,
`soundcloud`) and names the offending entry. A name that is already used is `400 type: not_valid, field: name,
message: "Patch name already taken."`. The SPA marks `field` in the form (`github` and `index` for a source URL).

## Endpoints

Sign-in and session endpoints are above. Anonymous means no valid session. Every id parameter that is not a
24-character hex string answers `400 { success: false, status: 400, message: "Invalid patch ID." }`, on every route.

### `GET /patches`

Anonymous. Lists patches, sorted by name ignoring case.
Query filters (strings, exact match): `author.name`, `author.wordpressId` (digits). Others are ignored.

`200 { success: true, count, result: [<summary>] }`. **Unpublished (private) patches are excluded**, except that an
authenticated caller also sees their own: see "Policy (c)". The SPA shows "My patches" by filtering this list
in the browser (`author.wordpressId` equals the user's `wpUserId`), so a signed-in user finds their own drafts there.

### `GET /patch/:id` and `GET /patch/?seoName=<seoName>`

Anonymous. `200 { success: true, result: <patch> }`.
- `404 "Patch not found."` for an unknown id or seoName. A private (unpublished) patch stays retrievable by direct
  link for anyone who knows its id or seoName (see Policy (c)); only listing hides it.
- `GET /patch/` without a string `seoName` is `400 { success: false, status: 400, message: "Invalid seoName." }`.
- The SPA only calls the `seoName` form and treats a `404` as "patch not found".

### `POST /patches`

Create a patch. Body `{ patch: {…}, fileUploadToken?: <string> }`.

- Anonymous: `401 "Access denied."`.
- Author: the user (`{ wordpressId: <wpUserId> }`), whatever the body says. **Only an admin may set an author**, and
  only to a `wpUserId` that exists in `users`; otherwise `400 { type: "not_valid", field: "author", message: "Unknown
  author." }`. An admin who sends no author is the author. See "Policy (a)".
- `creationTimeUtc` is the time of the request, except that an admin may set it.
- Missing `name` → `untitled-<hex>`. Missing `patch` entirely creates such an unnamed draft.
- Default values and field cleaning as in the table above; unknown fields are dropped. **The server owns
  `downloadCount` and `starList`:** both are ignored on create (empty on the stored patch, not validated), whatever the
  body sends. `published` is still taken from the body, but a truthy `published` is refused (below). See "Policy (b)".
- **`published: true` is refused.** A new patch has no build, so it can never pass the publish checks: the
  request gets the same `422 { type: "publish_checks", failures: [...] }` as `PUT` (`api/lib/publish-check.js`), after
  field validation, and nothing is stored. The SPA creates patches private. `forkOf` in the body is ignored.
- `fileUploadToken`: the token answered by `POST /uploads`. The files uploaded under it (by this user) move to the new
  patch's directory, and the entries of `github` that name them (`/api/patch/tmp-…/files/<name>`, alone or on a
  RebelTech host) are rewritten to `/api/patch/<new id>/files/<name>`. The move takes folders along (names of up to
  three segments, "File names"); dot-files and symlinks are not moved. A token with no files is harmless; a malformed
  token is `400 "Invalid file upload token."`.
- `200 { success: true, message: "New patch saved.", patch: <patch as stored>, _id, seoName, url }`, where `url`
  is `<PUBLIC_BASE_URL>/patch/<seoName>`.
- `400` validation errors, `400 "Patch name already taken."`.

### `PUT /patch/:id`

Replace a patch. Body `{ patch: {…} }`; **the patch to update is `patch._id` from the body**, the id in the URL
must be well formed (`400` otherwise) but is not otherwise used. All fields are replaced: stored fields missing from
the body are removed (defaults are re-applied). `author` must be in the body (required by validation).

- Anonymous: `401 "Access denied (1)."`.
- Not the owner and not an admin: `401 "You are not authorized to edit this patch."`.
- A non-admin's `author` is set to themselves and `creationTimeUtc` is kept. An admin may reassign `author`, but
  only to a `wpUserId` that exists in `users` (`400 "Unknown author."` otherwise), and sets `creationTimeUtc` when
  they send one (it is kept otherwise). `downloadCount` and `starList` are kept from the stored patch, whatever the
  body sends (the server owns them). See "Policy (a), (b)".
- `400 "Patch not found!"` when `_id` matches nothing; `400` validation errors (also a missing or non-string
  `name`); `400 "Patch name already taken."` (the patch's own name does not count).
- `200 { success: true, message: "Patch updated.", patch: <patch, as GET returns it>, _id, seoName }`. The SPA
  compares `seoName` with the old one and rewrites the URL.

#### Publishing

A `PUT` that changes a stored **private** patch to published (`published` true in the body, false in the stored
patch) is refused unless the patch, as sent, passes every check:

| `id` | Passes when |
| --- | --- |
| `description` | not empty after trimming |
| `instructions` | not empty after trimming |
| `parameters` | at least one parameter has a name that is not the default for its id (the defaults are A, B, C, D, Exp, Pushbutton; an empty list or only defaults fails) |
| `sysex` | a SysEx build exists on disk, on any platform (OWL2 or OWL3) |

Refusal is `422 { success: false, status: 422, type: "publish_checks", message: "This patch cannot be published yet. It needs: A description; ...", failures: [{ id, label }] }`, **every** failing check at once, and nothing is
stored. Only the owner or an admin gets this answer (anyone else gets the `401`). A patch that stays private, is
already published, or is being unpublished is not checked. The badge for a run confirmed on a device does
not exist yet and never blocks publishing.

The same function is `api/lib/publish-check.js` and, for the edit page's checklist, `spa/src/lib/publishCheck.js`;
`api/test/publish-check-sync.test.js` runs the same cases through both. The check uses the SPA's `sysExAvailable`
and `builds` to know about builds. `POST /patches` applies the same check to `published: true`.

#### Patch licence

The licence is stored on the patch (table above), edited on the patch page in edit mode (a text field with the
common open-source and Creative Commons identifiers offered as suggestions) and shown on the patch page. A patch
with no licence shows no licence line at all (no label and no placeholder); the editor field stays.

The one-off analysis tool (`tools/licence-analysis`, `docs` in its README) only proposes licences for existing
patches. Its output is not applied anywhere. Once the operator has approved a CSV or JSON report, applying it is a
separate step: for each approved row set `licence` to `proposed_licence` on the patch `patch_id`, in the migrated
database (for example `db.patches.updateOne({ _id: ObjectId(patch_id), licence: { $exists: false } }, { $set: {
licence } })`), skipping `unknown` rows, which stay "not specified". Nothing in the repo does this.

### Related patches and forks

Two fields are added to the patch as `GET /patch/:id` and `?seoName=` return it: `forkCount` (how many patches were
forked from this one, private forks included) and, on a fork, `forkOf: { _id, seoName, name, author: { wordpressId,
name } | null, deleted? }` (the original as it is now; when it was deleted, `author` is null, `deleted` is `true` and
`_id`, `seoName` and `name` are the stored copy). The patch page links to a live original and shows the name of a
deleted one as plain text. Stored, `forkOf` is
`{ id, seoName, name }`. It is server-owned: set by the fork route only, kept on `PUT`, ignored in a `POST`/`PUT` body.

#### `GET /patch/:id/related[?limit=6]`

"More like this". Published patches that share a tag with the patch (compared without regard to case) or have the same
author (the same WordPress ID, or the same author name when the patch has no WordPress ID), never the patch itself and never a private patch (not even the caller's own). Ranked by score, 2 per shared tag
plus 1 for the same author; a tie goes to the patch with more stars, then the newer one, then the name. `limit` is 1 to
24 (6 by default; anything else gives 6). `200 { success, count, result: [<summary> + sharedTags, sameAuthor] }`, where a
summary is as in `GET /patches` with the author's display name. `404` for an unknown id, `400` for a malformed one.
Anonymous callers may use it.

#### `POST /patch/:id/fork`

Signed in only (`401 "Access denied (1)."`). Copies the patch to the caller: sources (the files stored by this API are
copied to the new patch's directory and their `github` URLs rewritten; GitHub URLs are kept), `description`,
`instructions`, `parameters`, `tags`, `licence`, `originalAuthor` and the other technical fields. The copy is **private**, owned by the
caller, with the name `<name> (fork)` (`(fork 2)`, ... when taken), `forkOf` set, no stars and no downloads. It is not
built: like any new patch, it is compiled when its owner presses COMPILE. A private patch can be forked by its owner or an
admin only (`404` for anyone else, as for an unknown id).
`200 { success, message, _id, seoName, patch }`.

### Preview audio: `/patch/:id/preview-audio` (RECORD)

On the Play tab anybody can press RECORD to record the emulator's output. While recording, Save ends the recording and
writes the clip to a file in the browser, and Discard drops it; nothing is kept or uploaded without Save, and RECORD is
off while comparing (the Compare tab). After Save the clip can be played back. The patch's author or an
admin can keep a saved clip as the patch's preview; the patch page (About tab) then offers it as the preview audio.
Nothing recorded by anybody else is ever uploaded.

- `POST /patch/:id/preview-audio`: the owner or an admin. `multipart/form-data` with one file part named `audio`.
  The type is found from the file's first bytes, whatever its name or claimed type: WebM (Chrome), Ogg (Firefox),
  MP4/M4A (Safari), WAV or MP3. At most `UPLOAD_MAX_PREVIEW_AUDIO_BYTES` (4000000; 30 s of WebM/Opus is under 1 MB).
  Stored as `<UPLOAD_PATH>/patch-previews/<patchId>-<16 hex>.<ext>` with `previewAudio: { name, type, version, size }`
  on the patch. A patch has one: a new recording replaces the old one and deletes its file. `200 { success,
  previewAudioUrl }`. `400` (`type: "not_valid"`, `field: "audio"`) for no file, a type that is not accepted or a
  file over the limit; `401` for an anonymous caller or a user who may not edit the patch; `404` for no such patch.
- `DELETE /patch/:id/preview-audio`: the owner or an admin; removes the recording and its file. `200 { success }`.
- `GET /patch/:id/preview-audio`: anybody (like the patch itself). The file with the type found when it was stored,
  `X-Content-Type-Options: nosniff`, a sandboxing `Content-Security-Policy`, range requests. `404` when none is kept.

`previewAudio` is server-owned: ignored on `POST /patches` and `PUT /patch/:id` (the stored one is kept), removed
with the patch. A fork does not copy it.

### `DELETE /patch/:id`

- Anonymous: `401 "Access denied (1)."`.
- `400 "Invalid patch ID."`, `404 "Patch not found."`, `401 "You are not authorized to delete this patch."` (not
  owner, not admin).
- `200 { success: true, message: "Patch deleted successfully." }`. The patch's source files (its upload directory)
  are deleted with it.

### `POST /patch/:id/star`, `DELETE /patch/:id/star`

Star or unstar the patch for the current user; the SPA sends no body (`Content-Type: application/json`).
Signed-in users only: anonymous `401 "Access denied (1)."`. `userId` is the user's `wpUserId` (what the SPA calls
`currentUser.ID`).

- `POST`: `200 { success: true, result: { userId, timeStamp } }`. A user has at most one star per patch (a second
  `POST` changes nothing). A patch id that does not exist is `404 "Patch not found."`.
- `DELETE`: `200 { success: true }`, also when there was no star.
- A malformed id is `400 "Invalid patch ID."`.

### File names

A stored file's name is one to **three** segments joined by `/` (`Main.pd`, `lib/voice.pd`, `lib/osc/saw.pd`), each
segment `[A-Za-z0-9_-][A-Za-z0-9._-]*` (so no empty segment, no `.` or `..`, no dot-file, no `\`, no NUL, nothing
else), at most **200** characters in all (`api/lib/file-names.js`). A `/` means nested folders below the patch's
directory: `lib/voice.pd` is stored as `UPLOAD_PATH/<patchId>/lib/voice.pd`, and served and written as
`/api/patch/<patchId>/files/lib/voice.pd`. Files stored before this rule existed keep their flat names; nothing was
moved. `github` stays an array of strings (the URL paths); nothing indexes or queries files by name.

- **On the wire** the name is the rest of the path after `/files/`, one URL segment per name segment, each
  percent-encoded on its own (`encodeURIComponent` of each segment, joined by `/`). Each segment is checked after
  decoding, so an encoded `/` (`%2F`) is never a folder separator: `.../files/lib%2Fvoice.pd` is `400 "Invalid file
  name."` on `PUT` and `404` on `GET` when it reaches the API. (Behind nginx in production it may not: nginx decodes
  `%2F` before it proxies, which is why the route takes real `/`s.) The same holds for `%2e%2e`, `%5C` and `%00`.
- **Paths** are resolved inside the patch's directory and checked to stay there; folders are made one level at a
  time as a file is written. **No symlink is followed**: a symlink as the patch's directory, as a folder or as the
  file itself makes `GET` answer `404` and `PUT` `400 "Invalid file path."` (the API makes every file and folder
  there itself, so a symlink is never one of its own). A file where a folder of the name must go (`Main.pd/x.pd`
  when `Main.pd` is a file), or a folder where the file must go, is `409 "A file or folder of that name is in the
  way."`.
- **Uploads stay flat**: `POST /patch/:id/files` and `POST /uploads` drop any path from an uploaded file's name
  (below). A nested file is written with `PUT /patch/:id/files/<name>` only.
- **Builds stay flat**: `PUT /builds/:id` reads a patch's stored files by flat name only, so a patch with a nested
  file in `github` fails to build (`"Download of <url> failed."`) and no nested name ever reaches the compiler or
  OwlProgram's command line (the compiler refuses a path in a file name too).

### `POST /patch/:id/files`

Uploads source files for an existing patch: the owner or an admin. `multipart/form-data`, one or more parts named
`files` (a file part, any other part name is ignored). Needs `X-Requested-With`.

- `200 { files: [{ name, path, err, msg }] }`, one entry per file in the order sent. `name` is the stored name,
  `path` the file's URL path (`/api/patch/<patchId>/files/<name>`, present when it was stored), `err` a boolean and
  `msg` `"File uploaded successfully."` or why it failed. The SPA adds the `path` of each successful file to the
  patch's `github` and saves the patch (`PUT`); nothing else records the file (`PUT /patch/:id/files/:name` with
  `If-None-Match: *` does, for the pd-editor).
- **Limits, checked in the API, on each file on its own** (a bad file does not stop the others, and the request
  still answers `200`): at most **256000 bytes** (`"File is too large."`); the extension (after the last dot,
  compared **in lowercase**, so `.CPP` is accepted) one of `c h cc cpp hpp s pd dsp maxproj maxpat gendsp genexpr
  soul soulpatch` (`"File extension not valid."`); no `.php`, `.phtml`, `.phar`... and no content that starts with
  `<?php` (`"File type not allowed."`); a name with nothing usable left (`"Invalid file name."`). At most 20 files per
  request (`400 "At most 20 files per request."`).
- **Names** are reduced to `[A-Za-z0-9._-]`: everything up to the last `/` or `\` is dropped, any other character
  becomes `_`, leading dots become `_`, at most 200 characters. Files are written directly below the patch's
  directory and nowhere else. A file with the name of an existing one replaces it.
- `401 "Access denied (1)."` anonymous; `401 "You are not authorized to edit this patch."`; `404 "Patch not found."`;
  `400 "Invalid patch ID."`; `400 "No files uploaded."`; `400 "Expected a multipart/form-data request."`.

### `POST /uploads`

Uploads source files for a patch that is not saved yet: any signed-in user. Same request, limits and names as
`POST /patch/:id/files`, plus an optional text field `fileUploadToken` (8 to 64 characters of `A-Za-z0-9_-`; send it
before the files, or in any order: the server reads the whole request). Without one the API makes a token up.

- `200 { fileUploadToken, files: [{ name, path, err, msg }] }`. The files are in a temporary directory that belongs to
  the user and the token; `path` is `/api/patch/tmp-<32 hex>/files/<name>`. Send the token again to add more files to
  the same directory, and in the body of `POST /patches` to move them to the new patch. Unclaimed temporary directories
  are deleted after 24 hours (`UPLOAD_TMP_MAX_AGE_SECONDS`). Another user cannot claim a token: the directory name
  depends on the user too.
- `401 "Access denied."` anonymous; `400 "Invalid file upload token."`; `400 "No files uploaded."`.

### `GET /patch/:id/files/:name`

`:name` may be `/`-separated (`lib/voice.pd`, see "File names"); the route is the catch-all `/:id/files/*name`.
Anonymous. Serves a stored source file (`:id` is a patch id or a `tmp-<32 hex>` directory). `200`, the file as
`Content-Type: text/plain; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`,
`Content-Security-Policy: sandbox`: never as HTML or script, whatever it contains. `404 "File not found."` for an
unknown file, a name that breaks the rule of "File names" (no dot-files, no `..`, no encoded `/`, at most three
segments) or a symlink on the way; `400 "Invalid patch ID."`. This replaces
`/wp-content/uploads/patch-files/<dir>/<file>`; the SPA fetches it to show the code.

### Author profile: `/users/:wpUserId`

A user may add an optional **blurb**, **website** and **avatar** to their own profile (the SPA's My Patches page has the form).
They are stored on the user and returned with the author: by `GET /me`, `GET /authors`, the `author` of `GET /patch/...`
and `GET /users/:wpUserId`. Only those that are set are returned. `:wpUserId` is a positive integer (`400 "Invalid user ID."`
otherwise). A write is for **the user themselves only**: `401 "Access denied."` anonymous, `401 "You are not authorized to
edit this profile."` for anybody else, administrators included. Writes need `X-Requested-With`.

- Blurb: plain text (never interpreted as markup), trimmed, at most 500 characters, no control characters other than
  newlines. Website: an `http://` or `https://` URL, at most 255 characters, no user name or password, no spaces or
  `<>"'\`.
- Stored `soundcloud`, `bandcamp`, `github` and `community` values from an earlier profile form are kept in the
  database but are not returned anywhere, and the profile route ignores those fields in a body (it neither validates,
  stores nor clears them).
  A bad value is `400 { type: "not_valid", field: "blurb"|"website"|"avatar", message }`.
- Avatar: a PNG, JPEG, GIF or WebP image of at most 200000 bytes (`UPLOAD_MAX_AVATAR_BYTES`), recognised by its first
  bytes, not by its name or the type the client sends (so no SVG or HTML). Stored as `UPLOAD_PATH/avatars/<wpUserId>-<hex>.<ext>`;
  a new avatar replaces the old file. `avatarUrl` is `/api/users/<wpUserId>/avatar?v=<version>`.

#### `GET /users/:wpUserId`

Anonymous. `200 { success: true, result: { wpUserId, name, blurb?, website?, avatarUrl? } }`; `404 "User not found."`.

#### `PUT /users/:wpUserId/profile`

Body `{ blurb?, website? }`. Only the fields present change; an empty string or `null` clears one. Other fields are ignored
(a user cannot set `displayName` or `isAdmin` here). `200 { success: true, result: <as GET /users/:wpUserId> }`.

#### `POST /users/:wpUserId/avatar`, `DELETE /users/:wpUserId/avatar`

`POST`: `multipart/form-data` with one file part named `avatar`. `200 { success: true, result }` with the new `avatarUrl`;
`400 "No avatar uploaded."`, `400 "Expected a multipart/form-data request."`, or the `avatar` validation error above.
`DELETE`: removes the avatar and its file, `200 { success: true, result }`.

#### `GET /users/:wpUserId/avatar`

Anonymous. The image, with the type found from its bytes, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`
and `Content-Security-Policy: default-src 'none'; sandbox`. `404 "Avatar not found."`.

### My devices: `/me/devices`

The OWL devices a signed-in user has connected, shown on the Play tab. Owner only: anonymous gets `401 "Access denied."`,
and a user only ever sees and deletes their own devices. A `devices` collection, one record per user and key.

- `GET /me/devices`: `200 { success, result: [ device ] }`, most recently connected first.
- `POST /me/devices` `{ name, uid?, model?, firmware? }`: records a connection. `201` when the device is new, `200` when
  it was known (its `lastConnectedAt` and fields are updated). `name` is the MIDI port name (required, at most 100
  characters); `uid`, `model`, `firmware` are optional. All are single-line text of at most 100 characters; anything
  else is `400 { type: "not_valid", field }`. At 20 devices a new one is `409`; the user removes one first.
- `DELETE /me/devices/:id`: `200 { success: true }`; `404` when the user has no such device (including another user's);
  `400` for a malformed id.

A device is `{ id, key, name, uid?, model?, firmware?, createdAt, lastConnectedAt }`.

**Device identity.** The OpenWare firmware answers the sysex request `SYSEX_DEVICE_ID` (0x21) with a string, which the SPA
shows as "Device UUID" and sends as `uid`. (The OwlProgram sources in this loop define only the command number, not the
reply, so the format is taken from the firmware's behaviour, not checked here.) The `key` is `uid:<uid>` when a UID is
known, else `port:<name>`: the port name stands in for the model, as the browser exposes nothing else. A device recorded
by port name and later seen with a UID is the same record (it adopts the UID). The SPA records a device when the user
connects, once the UID arrives or after 3 seconds without one.

On the Play tab, a device counts as detected when the browser lists a MIDI input port with its `name`. Connect is disabled
otherwise. Connect uses the first `OWL-*` port, as the Connect to Device button does.

### Compositions: `/compositions`

The composition editor is paused and off by default: the routes below are not mounted, so each answers `404`, and the
SPA has no `/compose` page and no Compose link. `COMPOSITION_ENABLED=1` turns the routes on in the API
(`api/example.env`), and the same variable at SPA build time (`COMPOSITION_ENABLED=1 npm run build` in `spa/`) puts
the page and the link back. The compose files take both from `COMPOSITION_ENABLED` in `deploy/.env` (the web image is
rebuilt for it). Saved compositions stay in the database either way.

A user's saved compositions: a series chain of library fx and the hardware controls that drive their parameters, as
the composition editor writes it. For signed-in users only (anonymous `401 "Access denied."`), and a user only ever
sees and changes their own: another user's composition is `404`, as a malformed id is. A `compositions` collection:
`{ _id, userId, name, descriptor, boxes, built?, createdAt, updatedAt }`. Writes need `X-Requested-With`. Saving only stores;
`POST /compositions/:id/build` compiles.

- `GET /compositions`: `200 { success: true, result: [ { id, name, boxCount, createdAt, updatedAt } ] }`, most
  recently updated first.
- `GET /compositions/:id`: `200 { success: true, result: composition }`, `404 "Composition not found."`.
- `POST /compositions` `{ name, descriptor, boxes }`: `201 { success: true, result: composition }`. At 100 compositions
  a new one is `409`.
- `PUT /compositions/:id` `{ name, descriptor, boxes }`: replaces the three fields; `200 { success: true, result:
  composition }`, `404`.

- `POST /compositions/:id/build` `{ platform? }`: builds the saved composition (below). `platform` is `OWL2` (the default,
  which also makes the web build) or `OWL3`.

A composition is `{ id, name, descriptor, boxes, built, createdAt, updatedAt }`; `built` is `null` until it has been
built, then `{ patchId, seoName, builtAt }` of the patch that holds the build.

- `name`: 1 to 100 characters after trimming, no control characters. Not unique.
- `descriptor`: the composition descriptor (`composition/docs/descriptor.md`), at most 32 boxes. It must pass the
  descriptor validator (`lib/composition-descriptor.js`, a copy of `composition/src/validate.js`: the API image is
  built from `api/` alone; `test/composition-sync.test.js` runs the same cases through all copies). The descriptor
  names no library patch.
- `boxes`: an object with one entry for each box `id` of the descriptor's chain and no other:
  `{ patchId, seoName, name }`, the library patch the box was made from (`patchId` 24 hex characters). The API does
  not check that the patch exists or is readable: whoever compiles the composition does.

A body that fails is `400 { type: "not_valid", field: "name" | "descriptor" | "boxes", message }`; for `descriptor`
the validator's messages are also in `errors` (an array of strings that start with the path of the field).

#### Building a composition: `POST /compositions/:id/build`

Owner only, with the same authentication as the rest of `/compositions` (anonymous `401`, another user's or a malformed
id `404`, no `X-Requested-With` `403`, a `platform` other than `OWL2` or `OWL3` `400`). The API reads the sources of each
box from the library patch named in `boxes` (the files of its `github` list, as `PUT /builds/:id` reads them; the main
file is the class file of a C++ box, the `.dsp` of a Faust box), and sends the compiler service the descriptor and those
sources only (`compilationType: "composition"`, compiler/README.md). The service runs the composition compiler
(`composition/bin/compose.js`) and answers like any compile.

The answer is the one of `PUT /builds/:id`, `200 { message, stdout, stderr, success, status: 200 }`. A build that cannot
be made is `success: false`, not an HTTP error:

- a box whose library patch has no source, is gone from the library, or is private to someone else gives
  `errors: [ { box, message } ]`, one for every such box, each message naming the box and its patch
  (`Box "bare" (patch "Bare"): No source code available for this patch.`), and `stderr` holds the same lines; the
  compiler is not called;
- a box whose source does not compile (for the device build or the web build) gives
  `errors: [ { box, patch, message, diagnostics } ]`, one for each such box: `patch` is the name of the library patch
  the box was made from, `diagnostics` the compiler's own errors in that box's files (each a string: the error with the
  source lines the compiler prints under it, file names without directories), and `message` is
  `Box "<box>" (patch "<patch>"): the source does not compile.` followed by those errors. `stderr` holds the same text,
  and `stdout` is empty: no job paths and none of the build's other output. An error found by both builds is listed once;
- a language that cannot be composed, or any other failure of the compiler (an error that is in no box's source, a patch
  that does not fit), is the compiler's own message in `stderr`.

`503` (compiler busy, with `Retry-After`), `502` and `504` are as for `PUT /builds/:id`; nothing is stored then.

A successful build adds `patchId` and `seoName` and is stored as a patch of the user's own, `published: false`, named like
the composition (with the last six characters of the composition's id added when another patch has that name), with the
frame's inputs and outputs, a parameter for each hardware control the descriptor assigns (named as the descriptor names
it) and no source files. It is a patch like any other: `GET /patch/:id`, `GET /builds/:id?format=sysex|js` and the web
preview and device loading in the SPA work on it. Building again replaces its builds in place; `built` on the composition
names it. Builds of one composition run one after another, so two requests made at once give the same `patchId` (the
second waits for the first and updates its patch) and never two patches; a build that fails does not hold back the next. Only the platform asked for is built: `OWL2` makes the `.syx` and the web build, `OWL3` its `.syx`.

### Collections: `/collections`

Curated sets of patches with a narrative, shown at `/collections` and `/collections/:slug` on the site. Stored in the
`collections` collection: `{ slug, title, narrative, cover, patches, author: { wordpressId }, published, createdAt,
updatedAt }`. Created, changed and deleted by **administrators and editors** (`users.isAdmin`, `users.isEditor`; the
editor role is new with collections, set in the `users` document, and `isEditor` shows in `GET /me`); everybody else
gets `401 "You are not authorized to edit collections."`, anonymous `401 "Access denied."`. Writes need
`X-Requested-With`. Errors for a bad field are `400` with `field`.

Fields: `title` (required, at most 120 characters); `slug` (on create only, else made from the title; lowercase
letters, digits and single hyphens, at most 60, not `media` or `new`, unique: `400` on `slug` when taken; never changes);
`narrative` (markdown, at most 50000 characters); `cover` (`null`, or the `path` of an uploaded image); `published`
(boolean, default `false`; a `PUT` without it unpublishes); `patches` is read-only, the names embedded in the narrative.

**The narrative.** Markdown, and **raw HTML is never kept**: tags, comments and script, style and iframe blocks are
removed when it is saved (not in code blocks or code spans), and the SPA does not render HTML either. Images are
`![alt](path-or-https-url)`. Three embeds each sit alone on a line (not inside a code block):

- `{{patch: Name}}`: a card linking to the patch with this `seoName` or `name`.
- `{{video: URL}}`: a video, only `https` addresses on YouTube (`youtube.com/watch?v=ID`, `youtu.be/ID`,
  `youtube.com/embed/ID`) or Vimeo (`vimeo.com/ID`, `player.vimeo.com/video/ID`). Anything else is
  `400` on `narrative`. The SPA builds the iframe itself (`youtube-nocookie.com/embed/ID`, `player.vimeo.com/video/ID`).
- `{{audio: /api/collections/media/<name>}}`: an uploaded audio file (anything else is `400` on `narrative`).

#### `GET /collections`

`200 { success, count, result: [{ slug, title, summary, cover, author: { wordpressId, name }, published, patchCount,
createdAt, updatedAt }] }`, newest first. Published collections only; administrators and editors also get the others.

#### `GET /collections/:slug`

`200 { success, result: { slug, title, narrative, cover, patches, author, published, createdAt, updatedAt,
patchCards } }`. `patchCards` has the list entry (as in `GET /patches`) of each embedded patch that exists and is
published, in the order embedded. `404 "Collection not found."`, also for an unpublished one unless the caller is an
administrator or editor.

#### `POST /collections`, `PUT /collections/:slug`, `DELETE /collections/:slug`

`POST` takes `{ title, narrative?, cover?, published?, slug? }`; the author is the caller. `PUT` takes the same
(without `slug`) and replaces the fields; author and slug stay. Both answer `200 { success, result }` with the
collection as in `GET /collections/:slug` (without `patchCards`). `DELETE` answers `200 { success, message }`. Media
files are not orphaned: deleting a collection deletes the uploaded files that only it refers to, and a `PUT` that no
longer refers to a file (in `cover` or anywhere in `narrative`) deletes it. A file that another collection (published
or not) still refers to is never deleted. `404` for an unknown slug.

#### `GET /collections/media`

Administrators only (`401` otherwise): `200 { success, count, result: [name] }`, the stored media files that no
collection refers to (files uploaded but never saved into a collection, or left from before cleanup existed). It
only lists; delete them by hand from `<UPLOAD_PATH>/collection-media/` after checking.

#### `POST /collections/media`, `GET /collections/media/:name`

Upload images and audio (administrators and editors): `multipart/form-data`, parts named `files`, at most 10. Each file
is checked on its own; the answer is `200 { files: [{ name, path, kind, type, err, msg }] }` with `kind` `image` or
`audio` and `path` `/api/collections/media/<16 hex>.<ext>` when stored. The type comes from the file's first bytes:
images PNG, JPEG, GIF, WebP (at most 2000000 bytes, `UPLOAD_MAX_COLLECTION_IMAGE_BYTES`; no SVG); audio MP3, Ogg, WAV,
FLAC, M4A (at most 8000000 bytes, `UPLOAD_MAX_COLLECTION_AUDIO_BYTES`). Anything else is `"File type not allowed..."`,
too large is `"File is too large."`. Stored as `<UPLOAD_PATH>/collection-media/<name>` under a made-up name.
`GET` is anonymous and serves the file with its type, `nosniff` and `Content-Security-Policy: sandbox`;
`404 "File not found."` for any other name.

### Device runs and stats

A signed-in user reports from the Play tab that a patch works or fails on a connected device. Every report is kept
(a `runs` collection); none is overwritten or deleted.

#### `POST /runs`

Signed-in users only (`401 "Access denied."`). Body `{ patchId, platform?, device, firmware?, cpu?, mem?, result, note? }`:

- `patchId`: a patch id (`400` if malformed, `404` if there is no such patch).
- `platform`: `OWL2` (default) or `OWL3`. `400` when the patch has no build for it.
- `device`: the device's name (required, at most 100 characters). `firmware`: at most 100 characters.
- `cpu`: percent, a number from 0 to 100. `mem`: bytes, a number from 0 to 4294967296. Both optional; the SPA reads them
  from the device's status message (`CPU: 38% Memory: 12345`).
- `result`: `works` or `fails`. `note`: at most 500 characters.

Rate limit: each user may send at most `RUNS_RATE_LIMIT` (default 60) requests per `RUNS_RATE_WINDOW_SECONDS` (default
3600, so 60 an hour). The window starts at the user's first request and every request counts, valid or not. Above the limit
the answer is `429 { success: false, status: 429, message, retryAfter }` with a `Retry-After` header (whole seconds until
the window ends); other users are unaffected. A new window starts after that. Counts are kept in memory by
`lib/runs-rate-limit.js`, so an API restart clears them. `RUNS_RATE_LIMIT=0` turns the limit off.

Text is trimmed and has no control characters other than newlines; anything else is `400 { type: "not_valid", field }`.
The server fills in `compilerImage`, `compilerCommit` and `buildCompiledAt` from the build record of the patch and
platform (a build without a record counts as the OWL2 build with the old pinned image, as in `builds`), and `at`. Any
such fields in the body are ignored. `201 { success, result: run }`, with `compiler` (the short name) added and the user
left out. A run never blocks or changes publishing.

#### `GET /runs/:patchId`

Public. `{ success, result: { runs, changes } }`.

- `runs`: the latest run per device, platform and compiler, newest first. Each is `{ platform, device, firmware?, compiler,
  compilerImage, compilerCommit, buildCompiledAt, cpu?, mem?, result, note?, at }`. The patch page shows a badge for each,
  such as "Works on OWL-MIDI-1, 38% CPU (OwlProgram v24.1)".
- `changes`: for each device and platform, the latest change between two compiler versions, only when the CPU or memory
  went up. Entries are `{ device, platform, from, to, cpuDelta, memDelta, rose }` with `from` and `to` runs. The patch
  page shows them as a note.

**Changes between compilers.** For each patch, device and platform, the latest `works` run per compiler is taken, the
compilers are ordered by `buildCompiledAt`, and each consecutive pair is compared. A pair is a change when the CPU moved
by **5 percentage points or more**, or the memory by **10% or more of the earlier value**. `cpuDelta` and `memDelta` are
`to - from` (null when that value did not pass its threshold); `rose` is true when a value that passed went up. Runs that
failed, and runs without the value, are not compared.

#### Counters: `GET /stats`

A `counters` collection with one document per UTC day and patch: `loads` counts builds served (`GET /builds/:id` that
sent a file, any format or platform, including the in-line `download=0`; not a 202 or 404), `stores` counts patches
created (`POST /patches`) or edited (`PUT /patch/:id`). Counting never fails a request.

`GET /stats[?from=YYYY-MM-DD&to=YYYY-MM-DD]`: admin only (`401` anonymous, `403` otherwise). Defaults to the 30 days up to
today. `{ success, result: { from, to, totals: { loads, stores }, days: [ { day, loads, stores } ], patches: [ { patchId,
seoName, loads, stores } ] } }`, patches ordered by loads + stores, at most 100. `400` for a bad day.

#### `GET /stats/regressions`

Admin only. `{ success, result: [ { patchId, seoName, device, platform, from, to, cpuDelta, memDelta, rose } ] }`: every
change between two compiler versions on the same device, as defined above, over all patches, in either direction
(`rose` tells which). `seoName` is null for a deleted patch.

- **`ETag`** is strong: `"<sha256 of the file's bytes, 64 hex digits>"`, computed from the file on every read (nothing
  is stored). It is the tag `PUT /patch/:id/files/:name` takes in `If-Match`. There is no `Last-Modified`.
- **`If-None-Match`** (weak comparison: `W/"<tag>"` matches too, and `*` matches any file): a match answers `304` with
  the `ETag` and no body.
- An error answer here carries no `ETag`.

### `PUT /patch/:id/files/:name`

`:name` may be `/`-separated (`lib/voice.pd`, see "File names"), as for `GET`.
Writes one source file of an existing patch, with a precondition, so an editor never overwrites a change it has not
seen: the owner or an admin. Needs `X-Requested-With`. The body is the file's bytes, whatever the `Content-Type`
(`text/plain` is fine; `application/json` is not parsed), at most **256000 bytes** (`UPLOAD_MAX_FILE_BYTES`); larger
is `413 "File is too large."`. The name is not changed: it must already follow "File names" (one to three
`/`-separated segments of `[A-Za-z0-9._-]`, first character of each not a dot, at most 200 characters; `lib/voice.pd`
creates the folder `lib`), and its last segment must pass the upload checks of `POST /patch/:id/files` (extension,
no PHP).

Exactly one of these preconditions:

- **`If-Match: "<etag>"`** (or a list, or `*`): replace the file if it exists and its current tag is one of these
  (strong comparison: a weak `W/"…"` tag never matches; `*` matches any existing file).
  `200 { success: true, name, path, etag }` with `ETag: "<new tag>"`. `github` is not changed.
- **`If-None-Match: *`**: create the file if it does not exist. The same request appends its URL path
  (`/api/patch/<id>/files/<name>`) to the end of the patch's `github` list (one MongoDB `$addToSet`: the main file
  stays first, and a path already listed is not listed twice). `201 { success: true, name, path, etag }` with
  `ETag: "<new tag>"` and `Location: <path>`. The list holds at most `UPLOAD_MAX_FILES` (20) entries: a create past
  that is `400 "At most 20 files per patch."` and leaves no file behind; so does a failed database update (`500`).
  Any other `If-None-Match` value is `400 "If-None-Match must be *."`.

Answers:

- `412 { success: false, status: 412, message: "Precondition failed.", etag }` when the precondition fails (the file
  changed since that tag, it does not exist for `If-Match`, or it already exists for `If-None-Match: *`). `etag` and
  the `ETag` header are the file's current tag; both are absent (`etag: null`) when there is no file. Nothing is
  written. The editor reloads the file (`GET`) and merges, then retries with the new tag.
- `428` without `If-Match` or `If-None-Match`: nothing is written, so a client cannot overwrite blindly.
- `401 "Access denied (1)."` anonymous; `401 "You are not authorized to edit this patch."`; `404 "Patch not found."`;
  `400 "Invalid patch ID."`; `400 "Invalid file name."`, `400 "File extension not valid."`,
  `400 "File type not allowed."`; `400 "Invalid file path."` (a symlink on the way); `409 "A file or folder of that
  name is in the way."`; `403` without `X-Requested-With`.
- An answer carries an `ETag` only when it is a file's tag (`200`, `201`, `412` with a file).

The file is written to a temporary dot-file in the patch's directory and renamed, so a reader never sees half a file;
the compare and the rename (and, for a create, the `github` update) run under a per-file lock in the API process. The
API runs as one Node process; several processes would need a lock file instead. Folders in names (`lib/voice.pd`)
are supported, see "File names".

### `GET /authors`, `GET /tags`

Anonymous. `200 { success: true, count, result }`.
Query `onlyForPublicPatches`: default true; `0` or `false` includes unpublished patches.

- `/authors`: `[{ name, wordpressId?, blurb?, website?, avatarUrl? }]`, sorted by `name` ignoring case. Authors with a `wordpressId` get their
  `displayName` and their profile (see "Author profile") from `users` (an author with no user is left out, as one WordPress did not know was); the others are
  listed by their stored name.
- `/tags`: `[string]`, each tag once, sorted ignoring case.

### `GET /builds/:id`

Anonymous. Downloads a build of a patch. Query:
- `format`: `sysex` (default, alias `syx`), `js` or `c`. Anything else is `500 "Invalid format."`.
- `platform`: `OWL2` (default) or `OWL3`, for `sysex` (case-insensitive); anything else is `400 "Invalid platform."`.
  The OWL3 file is `<seoName>.owl3.syx` (a seoName never has a dot, so it cannot be another patch's).
- `download`: unless it is `0` or `false`, the file is sent as an attachment
  (`Content-Disposition: attachment; filename=<seoName>.syx|.min.js|.js|.zip`). `download=0` serves it inline;
  the SPA loads the JS build that way as a script, with `cachebust=<ms>`, and loads SysEx into a device with
  `format=sysex&download=1`.
- Content types: SysEx `application/octet-stream`, JS `text/javascript`, C `application/zip`.
- A SysEx download that is an attachment increments `downloadCount`.
- `400 "Invalid patch ID."`, `404 "Patch not found."`, `404 "Build file not available for this patch (in <format> format)."`
  (`(in sysex format, OWL3)` for a SysEx download).
- A SysEx download says which platform and compiler made the file, in response headers (exposed to CORS):
  `X-Build-Platform` (`OWL2`/`OWL3`), `X-Build-Compiler` (`OwlProgram v24.1`), `X-Build-Compiler-Image`,
  `X-Build-Compiled-At`. They describe the last good build; a failed compile never replaces it. (`GET /patch/:id`
  lists the same per platform as `builds`.)
- **On-demand OWL3 build**, **off unless `ON_DEMAND_BUILDS=1`** (when off, everybody gets the normal 404 below).
  `platform=OWL3` with no OWL3 build: a signed-in user's request queues a compile and is
  answered `202 { success, status: 202, message, build }` with `Retry-After: 10`; `build` is the job,
  `{ platform, state, attempts, queuedAt, retryAt?, message? }`, `state` one of `queued`, `compiling`, `waiting`
  (compiler busy or unavailable: retried after `BUILD_QUEUE_RETRY_SECONDS`, at most `BUILD_QUEUE_MAX_ATTEMPTS`
  attempts), `failed`. Repeating the request, or any concurrent request, for the same patch joins the one job. When
  the compile has succeeded the same URL answers 200 with the file. After a failed compile the request answers
  `404 "The OWL3 build failed."` (with `build`) for `BUILD_QUEUE_FAILURE_COOLDOWN` seconds, then queues again.
  Anonymous users never queue: they get the normal `404 "Build file not available ... OWL3)."`.

### `GET /builds/:id/status`

Anonymous. `?platform=OWL3` (the default) or `OWL2`. `{ platform, state }`: `ready` (the build file exists), the job's
state and fields as above, or `none`. `400 "Invalid platform."`, `404 "Patch not found."`. The SPA polls this after a 202.

**How the SPA uses it.** The SPA picks the build for the connected device's platform: `OWL3` when the device's
firmware string or port name says Genius, Xibeca or OWL3, `OWL2` when it says Pedal, Modular, Magus, Wizard,
Alchemist, Witch, Lich, OWL1 or OWL2, and otherwise it asks the user (the answer is kept for that connection). Load
and Store download `GET /builds/:id?format=sysex&platform=<platform>&download=1`. For a signed-in user with an
OWL3 device and a patch whose `builds` has no `OWL3`, the Play tab asks for `platform=OWL3` (the 202 queues the
compile), shows that it is compiling, waits `Retry-After` seconds between polls of `GET /builds/:id/status`, and
uploads when the state is `ready`; a `failed` state or the `404 "The OWL3 build failed."` is shown as the failure.
Anonymous users never make that request. No API field is needed for the patch page: it labels each build from
`builds.<platform>.compiler` and shows `buildFailures` (author and admin only) with the log.

### Build queue

Two things start compiles on their own, both in `api/lib` and both OWL3-only, and both leave the compiler's own limit
(2 at once, 503 when full) in charge: a 503 or an unreachable compiler means "try later", never "failed".

- **On-demand** (`lib/build-queue.js`): above, off unless `ON_DEMAND_BUILDS=1`. At most `BUILD_QUEUE_CONCURRENCY` (default 1) at once, so a slot stays
  for authors' own compiles. Jobs are kept in memory.
- **Background** (`lib/background-builds.js`), **off unless `BACKGROUND_BUILDS=1`**: builds the OWL3 builds that are
  missing, one at a time, and never rebuilds an existing build, so a new compiler image does not recompile the
  library. A compile starts only when all hold, checked before each one: inside the window
  (`BACKGROUND_BUILD_WINDOW`, `HH:MM-HH:MM` UTC, default `02:00-06:00`, may pass midnight); fewer than
  `BACKGROUND_BUILD_PER_NIGHT` (20) compiles started in this window (counted in the `buildqueue` collection, so a restart
  keeps it); no request seen for `BACKGROUND_BUILD_IDLE_MINUTES` (10); and no on-demand build queued, compiling or
  waiting (interactive builds always go first). It checks every `BACKGROUND_BUILD_TICK_SECONDS` (60).
  Order: popularity = `downloadCount` + 5 per entry of `starList`, highest first, newer patch first on a tie;
  published patches with sources only, Heavy patches excluded. A patch whose OWL3 compile failed is left alone for
  `BACKGROUND_BUILD_RETRY_DAYS` (30).

Files come from `SYSEX_PATH/<seoName>.syx` (OWL2), `SYSEX_PATH/<seoName>.owl3.syx` (OWL3), `JS_PATH/<seoName>[.min].js` (`.min` unless `JS_BUILD_TYPE=js`) and
`C_PATH/<patchId>/<seoName>.zip`, where `PUT /builds/:id` stores them (the PHP builder's layout, so older builds keep
working).

### `PUT /builds/:id`

Compile the patch. Optional body `{ format: 'sysex'|'js'|'c', platform: 'OWL2'|'OWL3' }` (`platform` defaults to
`OWL2`, the build the SPA asks for when a patch is created or edited). The owner or an admin; otherwise
`401 "You are not authorized to compile this patch."`. Anonymous `401 "Access denied."`. `400 "Invalid patch ID."`,
`400 "Invalid platform."`, `404 "Patch not found."`, `500 "Invalid format."`.
A `pdlang` patch (stored type, any case) is `501 { success: false, status: 501, message: "A pdlang patch has no
device build yet." }`, for every format and platform, and the compiler is not called: the compiler service has no
pdlang toolchain; the pd-editor compiles pdlang in the browser. `GET /builds/:id` is unchanged.

The API sends the patch to the compiler service of the platform (`compiler/README.md`, `POST <COMPILER_URL>/compile`
for OWL2, `<COMPILER_URL_OWL3>/compile` for OWL3, with `platform` in the request;
`api/lib/compiler-client.js`, `api/lib/patch-build.js`) and stores what comes back. No toolchain, PHP or child process
runs in the API.

- **Sources:** one file per `github` entry, in order (the first is the main file, as in `patch-builder.php`), sent
  base64-encoded: `/api/patch/<id or tmp-…>/files/<name>` (also on a RebelTech host) and the WordPress form
  `…/wp-content/uploads/patch-files/<dir>/<name>` are read from `UPLOAD_PATH/<dir>/<name>` (never from anywhere
  else); a GitHub blob URL is read through `https://api.github.com/repos/<o>/<r>/contents/<path>?ref=<branch>`. A file
  that cannot be read is a failed compile, `stderr` `"Download of <url> failed.\n"`, and the compiler is not called;
  no `github` at all gives `"No source code available for this patch.\n"`.
- **The request** also carries `name`, `inputs`, `outputs`, `parameters` (`{ id, name, io, type }`, `id` as a number)
  and `compilationType`: a stored `gen`, `maximilian`, `heavy` (the Heavy C export), `faust`, `pd` or `soul` is sent as
  is; otherwise the main file's extension decides, as in `patch-builder.php` (`.dsp` `faust`, `.pd` `pd`,
  `.soul`/`.soulpatch` `soul`, anything else `cpp`). `targets`: `["web"]` for `format: js`, else `["sysex", "web"]`
  (`patch-builder.php` built both by default, only the web build with `--web`); for `heavy` the compiler's default.
  An OWL3 compile asks for `["sysex"]` only (the web preview and the Heavy C export are OWL2's); an OWL3 `js` or `c`
  build, or a `heavy` patch, is `200 success: false` without calling the compiler.
- **Outputs** of a successful compile are written (to a temporary name, then renamed) to `SYSEX_PATH/<seoName>.syx`
  (`sysex`), `JS_PATH/<seoName>.min.js` (`web`) and, for any output named `*.zip`, `C_PATH/<patchId>/<seoName>.zip`.
  A wanted output that is missing turns the answer into a failure (`"The compiler returned no <target> build.\n"`
  appended to `stderr`), and nothing of that answer is written. OWL3 writes only `SYSEX_PATH/<seoName>.owl3.syx`.
  A failed compile never overwrites or removes the last good build.
- **Build records** (collection `builds`, one document per patch and platform, `{ patchId, platform, build,
  failures }`): a successful compile that stored a SysEx build or a Heavy C export sets
  `build: { compiledAt, compilerImage, compilerCommit }` from the compiler's answer (`compiler: { platform, image,
  commit }`); a failed one (a compile error, a time-out, a refused request, an unreadable source, a missing output)
  appends `{ failedAt, compilerImage, log }` to `failures` (the last five are kept) and leaves `build` and the files
  alone. A busy or unreachable compiler (`502`, `503`, `504`) records nothing. Deleting the patch deletes its records.
  `GET /patch/:id` shows them as `builds` and, to the author, `buildFailures`.
- **The answer** is what the SPA reads:
  `200 { success: <bool>, message: "Compilation succeeded."|"Compilation failed.", stdout, stderr, status: 200 }`,
  without the outputs. A compile error or a compile time-out is still HTTP 200 with `success: false` and the
  compiler's output; so is a request the compiler refuses because of the patch (its `400`, `413` or `501`: a file name
  or extension it does not take, a file over 256 kB, a compilation type not wired yet), with the compiler's reason in
  `stderr`. The SPA shows both logs in a dialog and, on success, reloads the patch and its JS build.
- **Try again later:** the compiler busy (its `503`) is
  `503 { success: false, status: 503, message: "The compiler is busy. Please try again in a minute.", retryAfter }`
  with the compiler's `Retry-After` header; the compiler unreachable or answering anything else is
  `502 "The compiler is not available. Please try again later."`; no answer within `COMPILER_CLIENT_TIMEOUT` is
  `504 "The compiler did not answer in time. Please try again later."`. The SPA shows `message` in its error dialog.
- **Time-outs:** the compiler gives up after `COMPILE_TIMEOUT` (default 180 s) and answers `success: false`; the API
  waits `COMPILER_CLIENT_TIMEOUT` (default `COMPILE_TIMEOUT` + 30 s) and refuses to start unless that is longer. A
  proxy in front of the API must wait longer still.

### Compile proxy: `GET /compile/health`, `POST /compile/compile`

The pd-editor compiles Pd patches in the browser through the pdlang compile service (pd-editor
`packages/compile-service`, whose README is the wire format). That service has no CORS, no authentication and
listens on 127.0.0.1 only, so the API forwards to it, same-origin and **for signed-in users only** (no public
compile service). On the site the routes are `/api/compile/health` and `/api/compile/compile`, through the same
`/api/` proxy as every other route (nginx, the dev front door). This is not the device build (`PUT /builds/:id`).

| Route | Forwarded to |
| --- | --- |
| `GET` (and `HEAD`) `/compile/health` | `GET <PDLANG_COMPILER_URL>/health` |
| `POST /compile/compile` | `POST <PDLANG_COMPILER_URL>/compile` |

- **Session:** anonymous (no valid session cookie) is `401 { success: false, status: 401, message: "Sign in to
  compile." }` on both routes, health included (the service's version and limits are not public either), before the
  body is read and whether or not a service is configured. The session is the existing cookie; nothing else is
  accepted.
- **CSRF:** `POST /compile/compile` needs `X-Requested-With` like every POST (`403` without it, before the session
  check). The editor's client must send it. `GET /compile/health` does not.
- **Forwarded:** the method, the path, the body bytes unchanged and its `Content-Type`; no other request header (no
  cookie, `Authorization`, `Origin`, `X-Requested-With` or `X-Forwarded-*`). `Host` is the configured URL's.
- **Answer:** the service's status and body unchanged, with its `Content-Type`, `Content-Length`, `Cache-Control`,
  `X-Content-Type-Options`, `Retry-After` and `Allow` headers; no other header of the service (no `Set-Cookie`). So a
  compile is `200 { ok, wasm, wasmSha256, diagnostics, log, cached, key, pdlang }` (an `ok: false` with diagnostics is
  still 200), and the service's own errors (`400` `invalid-json`/`invalid-request`, `413`, `415`, `500`, `503 busy`
  with `Retry-After`, `504 compile-timeout`) come back as `{ error: { code, message } }` with their status.
- **Answers of the proxy itself** have the API's error shape plus the service's `error` object, so the editor's client
  reads the same codes as from the service:
  `{ success: false, status, message, error: { code, message } }`, `Cache-Control: no-store`:

  | Status | `error.code` | When |
  | --- | --- | --- |
  | `413` | `too-large` | the body is over `PDLANG_COMPILER_MAX_BODY` (declared or sent); nothing is forwarded |
  | `502` | `service-unavailable` | the service cannot be reached |
  | `503` | `service-unavailable` | `PDLANG_COMPILER_URL` is not set (`message` says so) |
  | `504` | `service-timeout` | no answer within `PDLANG_COMPILER_TIMEOUT` (an answer still arriving then is cut off) |

- Another method on either path is `405` with `Allow` (`POST`, or `GET, HEAD`); another path under `/compile` is
  `404`. Both in the API's error shape, after the session check.
- **Limits:** `PDLANG_COMPILER_MAX_BODY` (default 4194304, the service's `PDE_COMPILER_MAX_BODY`; set both alike).
  `PDLANG_COMPILER_TIMEOUT` (default 45 s) is longer than the service's own compile deadline (30 s), so its
  `504 compile-timeout` gets through, and shorter than the editor's (60 s). nginx allows 10 MB bodies and waits 300 s.

Tests: `api/test/compile-proxy.test.js` (a stub service), `ci/full.d/75-compile-proxy.sh` (signs in through the mock
OIDC provider and compiles through the front door against a stub that keeps the service's checks).

## What replaced the WordPress calls

The SPA used to call WordPress (`admin-ajax.php`, `wp-content`) for these. The SPA requires none of them.

| Was | Now |
| --- | --- |
| `GET /wp-admin/admin-ajax.php?action=owl-get-current-user-info` | `GET /api/me` |
| `POST /wp-admin/admin-ajax.php`, `action=owl-patch-file-upload`, `files[]`, `patchId` or `fileUploadToken` | `POST /api/patch/:id/files` (existing patch) or `POST /api/uploads` (`files`, optional `fileUploadToken`) |
| `GET /wp-admin/admin-ajax.php?action=owl-patch-file-cleanup&patchId=<id>` after each save | nothing: `POST /patches` takes `fileUploadToken` and moves the files |
| `GET /wp-content/uploads/patch-files/<dir>/<file>` | `GET /api/patch/<id>/files/<name>` |
| the `login` route, WordPress's own login | `GET /api/login?provider=...` (a chooser page links to it); `POST /api/logout` |
| `GET https://api.github.com/repos/<o>/<r>/contents/<path>?ref=<branch>` | unchanged (third party) |

The old upload plugin refused uploads by a non-admin to an existing patch (its check needed `author.type`, which
nothing stored); the API lets the owner upload.

## Quirks kept for now

Behaviour that is wrong or odd but not changed; each is covered by a test.

- `PUT /patch/:id` takes the patch from the body and needs `author` in it.
- A published patch given `published: '0'` (string) is checked as published (needs description and
  instructions) and then stored as unpublished.
- `GET /builds/:id?download=` (empty) is an attachment, although the code tries to treat it as inline.
- A user can still set `published` on their own patch on create and update ((b) left `published` user-settable);
  `downloadCount` and `starList` are server-owned and ignored from the body.
- Files deleted from a patch's `github` list stay in its directory until the patch is deleted (the WordPress cleanup
  action that removed them is not replaced).
- The SPA's `loadPatchOnDevice` URL has a literal `&amp;` (`?format=sysex&amp;download=1`), so the server sees
  a parameter `amp;download` and uses the default format; it works because `sysex` is the default.

## Policy

Three behaviours with a security impact, decided as policy; the API behaves
as below. Each is **one function in `api/lib/policy.js`**. The old opt-in switches (`POLICY_STRICT_AUTHOR`,
`POLICY_SERVER_OWNED_FIELDS`, `POLICY_HIDE_UNPUBLISHED`) and their "today" branches are gone.

### (a) Who may choose the author of a patch (`POST /patches`, `PUT /patch/:id`)

Function `chooseAuthor`. **Decided (1a):** only an admin may set an author, and only to a `wpUserId` that exists in
`users` (`400 { type: "not_valid", field: "author", message: "Unknown author." }` otherwise), on both `POST` and
`PUT`; everyone else always gets themselves. This closes the impersonation gap where a patch could carry another
user's `wordpressId` (shown as theirs, editable and deletable by them) and makes the admin "create for a user" path
work (it used to reject itself with `Illegal author schema (1).`).

### (b) Fields a user may set

Function `restrictServerOwnedFields`. **Decided (2a):** the server owns `downloadCount` and `starList` (changed only
by downloads and the star endpoints: ignored on `POST`, kept from the stored patch on `PUT`), and `creationTimeUtc`
is admin-settable only (for the migration); `published` stays user-settable. A user can no longer forge or wipe the
stars and download count on their own patch. The SPA sends back the values it read, so this does not change what it
needs to send.

### (c) Private patches

Functions `visibleFilter` (lists) and `canView` was removed. **Decided (3):** a private (unpublished) patch never
appears in a list or search result (`GET /patches`, and the author and tag listings, which already default to
published-only), **except** that an authenticated caller still sees their own private patches so My Patches can find
them; admins are not special here (their own drafts plus the public ones, not everyone's). Retrieval by direct link is
unchanged: `GET /patch/:id` and `GET /patch/?seoName=` return a private patch to anyone who knows its id or seoName, as
before. Net: a private patch is reachable only if you already know its id; it never appears in a list or search result
for anyone but its owner. The list-leak fix is recorded in `docs/bugfixes.md`.

## Left for later

- **Builds** (`/builds`) keep their shape and are compiled by the compiler service. The production compose file
  (`deploy/docker-compose.yml`) runs the compiler next to the API on an internal network (`COMPILER_URL`), nginx
  waits 300 s, and `api/Dockerfile` is Node only.
- **Migration**: load the real `users` (with `identities: []`), copy the files to `UPLOAD_PATH/<patchId>/<name>`,
  and rewrite `github` entries from `.../wp-content/uploads/patch-files/<id>/<name>` to `/api/patch/<id>/files/<name>`;
  deduplicate `starList` entries per `userId`. The WordPress side issues the claims named in "Authentication".

## Configuration

Environment variables (`api/example.env` has the full list and comments).

| Variable | Meaning |
| --- | --- |
| `PUBLIC_BASE_URL` | The site's public origin: base of the default redirect URI and of the `url` in `POST /patches`. |
| `SESSION_SECRET` | Keys the hash of stored session ids and login states. |
| `SESSION_IDLE_SECONDS` | Idle time before a session ends (default 604800). |
| `SESSION_COOKIE_SECURE` | `false` only for a plain-http host that is not localhost or 127.0.0.1 (default on). |
| `OIDC_WORDPRESS_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET` | The WordPress provider; off without an issuer. |
| `OIDC_WORDPRESS_CLAIM_WP_USER_ID`, `_CLAIM_DISPLAY_NAME`, `_CLAIM_ADMIN` | Claim names (`wp_user_id`, `name`, `wp_admin`). |
| `OIDC_GOOGLE_CLIENT_ID`, `_CLIENT_SECRET` | The Google provider (issuer `https://accounts.google.com`); off without a client id. |
| `OIDC_<PROVIDER>_REDIRECT_URI`, `_SCOPE` | Override `<PUBLIC_BASE_URL>/api/login/callback` and `openid profile email`. |
| `UPLOAD_PATH` | Where source files are stored. |
| `UPLOAD_MAX_FILE_BYTES`, `UPLOAD_MAX_FILES`, `UPLOAD_TMP_MAX_AGE_SECONDS` | 256000, 20, 86400. |
| `UPLOAD_MAX_PREVIEW_AUDIO_BYTES` | 4000000: the largest recording kept as a patch preview. |
| `NODE_ENV`, `API_PORT`, `MONGO_CONNECTION_STRING`, `MONGO_COLLECTION` | As before. |
| `COMPILER_URL` | The OWL2 compiler service (default `http://compiler:8080`). |
| `COMPILER_URL_OWL3` | The OWL3 compiler service (default `http://compiler-owl3:8080`). |
| `LEGACY_COMPILER_IMAGE`, `LEGACY_COMPILER_COMMIT` | What an OWL2 build without a build record was made with (default: the image pinned before v24.1, `compiler/image.conf` `LEGACY_OWL2_*`). |
| `COMPILE_TIMEOUT`, `COMPILER_CLIENT_TIMEOUT` | The compiler's time-out (180 s, set it to the service's) and the API's (default + 30 s; must be longer). |
| `ON_DEMAND_BUILDS` | Queue an OWL3 compile when a signed-in user asks for a missing OWL3 build: off. |
| `BUILD_QUEUE_CONCURRENCY`, `BUILD_QUEUE_RETRY_SECONDS`, `BUILD_QUEUE_MAX_ATTEMPTS`, `BUILD_QUEUE_FAILURE_COOLDOWN` | On-demand OWL3 builds: simultaneous compiles (1, at most 2), wait after a busy compiler (60), attempts (5), seconds before a failed patch is queued again (600). |
| `BACKGROUND_BUILDS`, `BACKGROUND_BUILD_WINDOW`, `BACKGROUND_BUILD_PER_NIGHT`, `BACKGROUND_BUILD_IDLE_MINUTES`, `BACKGROUND_BUILD_TICK_SECONDS`, `BACKGROUND_BUILD_RETRY_DAYS` | The background OWL3 queue: off, `02:00-06:00` UTC, 20, 10, 60, 30. |
| `RUNS_RATE_LIMIT`, `RUNS_RATE_WINDOW_SECONDS` | `POST /runs` requests allowed per user per window (60; 0 is no limit) and the window's length (3600). |
| `SYSEX_PATH`, `JS_PATH`, `C_PATH`, `JS_BUILD_TYPE` | Where builds are stored (`JS_BUILD_TYPE` `min`, the default, or `js`). |
| `GITHUB_API_URL` | GitHub's API, for GitHub-hosted sources (default `https://api.github.com`; tests point it at a stub). |
| `PDLANG_COMPILER_URL` | The pd-editor's pdlang compile service behind `/compile` (empty, the default: the proxy answers `503`). In the compose stacks, `http://127.0.0.1:8741` with the `pdlang` profile (`deploy/README.md`). |
| `PDLANG_COMPILER_MAX_BODY`, `PDLANG_COMPILER_TIMEOUT` | The proxy's body limit (4194304 bytes, the service's) and time-out (45 s). |

Removed: `WORDPRESS_*`, `PATCH_UPLOAD_SECRET`, `JWT_SECRET`, `API_KEY`, `PATCH_SOURCE_URL_FRAGMENT`,
`PATCH_FILES_SOURCE_PATH`, `PATCH_BUILDER_PATH`, `HEAVY_BUILD_SCRIPT_PATH`, `BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`.

Collections: patches (`MONGO_COLLECTION`), `compositions`, `builds` (build records), `buildqueue` (the background queue's count per night), `users`, `sessions` (unique `sidHash`, TTL on `lastSeen`), `loginstates`
(TTL ten minutes). The API creates their indexes at start (`wpUserId` is unique).
