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

- JSON in, JSON out, except build downloads. CORS is open (`Access-Control-Allow-Origin: *`).
- Request bodies: JSON or URL-encoded form, at most 100 kB (body-parser's default); larger gives `413`.
  Malformed JSON gives `400`.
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
  createdAt, blurb?, website?, soundcloud?, bandcamp?, avatar? }`. `wpUserId` is the number that `author.wordpressId` and `starList.userId` hold.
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

`200 { loggedIn: false }`, or `200 { loggedIn: true, id, wpUserId, displayName, isAdmin, isEditor, blurb?, website?, soundcloud?, bandcamp?, avatarUrl? }`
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
| `compilationType` | string | `cpp` (default), `faust`, `pd`, `heavy`, `gen`, `soul`, `maximilian` (case-insensitive check, stored as sent). |
| `inputs`, `outputs` | integer | 0, 1 or 2 (default 0). |
| `parameters` | array | Items `{ id: number, name: string 1–255, io: 'input'\|'output', type: 'bool'\|'float' }`; other properties dropped. Default: A, B, C, D, Exp (float inputs 0–4) and Pushbutton (bool input 80). |
| `tags` | array of string | Trimmed. |
| `soundcloud` | array of string | Each `http(s)://[www.]soundcloud.com/<user>/<track>`. |
| `github` | array of string | Source file URLs (the name is historical). Each is a GitHub blob URL (`https://github.com/<o>/<r>/blob/<branch>/<path>`), or a file stored by this API: the path `/api/patch/<patchId>/files/<name>` (or `.../patch/tmp-<32 hex>/files/<name>`, a file uploaded before the patch was saved), alone or on a RebelTech host. The old form `<host>/wp-content/uploads/patch-files/<dir>/<file>` is still accepted until the migration rewrites the stored URLs. Other hosts, protocols and paths are refused. |
| `cycles`, `bytes` | integer ≥ 0 | Must already be integers (no rounding). |
| `creationTimeUtc` | integer | Milliseconds since the epoch. |
| `licence` | string | At most 100 characters, trimmed; free form. An SPDX identifier when one fits (`GPL-3.0-only`, `MIT`, `CC-BY-SA-4.0`, ...), as the licence-analysis tool proposes. **A new patch (`POST /patches`) with no `licence` gets `GPL-3.0-only`** (GPL v3, the project's licence); an empty string means "not specified". An existing patch with no licence keeps none: neither `PUT` nor reading adds one, and the SPA shows "not specified". See "Patch licence". |
| `published` | boolean | `'0'` and anything falsy → false, other values → true. |
| `downloadCount` | integer ≥ 0 | Incremented by SysEx downloads. |
| `starList` | array | `[{ userId: <wpUserId>, timeStamp: <ms> }]`. |

Responses for a single patch add, computed on read (not stored):

- `author.name`: the `displayName` of the user whose `wpUserId` is `author.wordpressId`, when there is one (read from the `users` collection; nothing external is called).
- `author.blurb`, `author.website`, `author.soundcloud`, `author.bandcamp`, `author.avatarUrl`: the author's profile (see "Author profile"), those that are set. Never stored in the patch; a `PUT` drops them.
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
- `previewAudioUrl`: when the author kept a recording as the patch's preview (DEL15), the URL path it is served from,
  `/api/patch/<id>/preview-audio?v=<version>`; absent otherwise. The stored `previewAudio` record is never returned.

A **summary** (list entries) has only `_id, name, author.name, author.url, author.wordpressId, tags, seoName,
creationTimeUtc, published, description, downloadCount, starList`. In a list `author.name` is the stored name, so
a WordPress author appears with `wordpressId` only; the SPA resolves names through `/authors`.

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
- **`published: true` is refused (issue33).** A new patch has no build, so it can never pass the publish checks: the
  request gets the same `422 { type: "publish_checks", failures: [...] }` as `PUT` (`api/lib/publish-check.js`), after
  field validation, and nothing is stored. The SPA creates patches private. `forkOf` in the body is ignored.
- `fileUploadToken`: the token answered by `POST /uploads`. The files uploaded under it (by this user) move to the new
  patch's directory, and the entries of `github` that name them (`/api/patch/tmp-…/files/<name>`, alone or on a
  RebelTech host) are rewritten to `/api/patch/<new id>/files/<name>`. A token with no files is harmless; a malformed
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

#### Publishing (DEL10)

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
already published, or is being unpublished is not checked. The badge for a run confirmed on a device (DEL11) does
not exist yet and never blocks publishing.

The same function is `api/lib/publish-check.js` and, for the edit page's checklist, `spa/src/lib/publishCheck.js`;
`api/test/publish-check-sync.test.js` runs the same cases through both. The check uses the SPA's `sysExAvailable`
and `builds` to know about builds. `POST /patches` applies the same check to `published: true` (issue33).

#### Patch licence (DEL18)

The licence is stored on the patch (table above), edited on the patch page in edit mode (a text field with the
common open-source and Creative Commons identifiers offered as suggestions) and shown on the patch page.

The one-off analysis tool (`tools/licence-analysis`, `docs` in its README) only proposes licences for existing
patches. Its output is not applied anywhere. Once the operator has approved a CSV or JSON report, applying it is a
separate step: for each approved row set `licence` to `proposed_licence` on the patch `patch_id`, in the migrated
database (for example `db.patches.updateOne({ _id: ObjectId(patch_id), licence: { $exists: false } }, { $set: {
licence } })`), skipping `unknown` rows, which stay "not specified". Nothing in the repo does this.

### Related patches and forks (DEL16)

Two fields are added to the patch as `GET /patch/:id` and `?seoName=` return it: `forkCount` (how many patches were
forked from this one, private forks included) and, on a fork, `forkOf: { _id, seoName, name, author: { wordpressId,
name } | null }` (the original as it is now; `author` is null when it was deleted). Stored, `forkOf` is
`{ id, seoName, name }`. It is server-owned: set by the fork route only, kept on `PUT`, ignored in a `POST`/`PUT` body.

#### `GET /patch/:id/related[?limit=6]`

"More like this". Published patches that share a tag with the patch (compared without regard to case) or have the same
author, never the patch itself and never a private patch (not even the caller's own). Ranked by score, 2 per shared tag
plus 1 for the same author; a tie goes to the patch with more stars, then the newer one, then the name. `limit` is 1 to
24 (6 by default; anything else gives 6). `200 { success, count, result: [<summary> + sharedTags, sameAuthor] }`, where a
summary is as in `GET /patches` with the author's display name. `404` for an unknown id, `400` for a malformed one.
Anonymous callers may use it.

#### `POST /patch/:id/fork`

Signed in only (`401 "Access denied (1)."`). Copies the patch to the caller: sources (the files stored by this API are
copied to the new patch's directory and their `github` URLs rewritten; GitHub URLs are kept), `description`,
`instructions`, `parameters`, `tags`, `licence` and the other technical fields. The copy is **private**, owned by the
caller, with the name `<name> (fork)` (`(fork 2)`, ... when taken), `forkOf` set, no stars and no downloads. Its OWL2 build
is queued as for any on-demand build (`docs/api.md`, "Build queue"). A private patch can be forked by its owner or an
admin only (`404` for anyone else, as for an unknown id).
`200 { success, message, _id, seoName, patch }`.

### Preview audio: `/patch/:id/preview-audio` (DEL15, "Record a clip")

On the Play tab anybody can record the emulator's output and listen to it in the browser. The patch's author or an
admin can keep a recording as the patch's preview; the patch page (About tab) then offers it as the preview audio.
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

### `POST /patch/:id/files`

Uploads source files for an existing patch: the owner or an admin. `multipart/form-data`, one or more parts named
`files` (a file part, any other part name is ignored). Needs `X-Requested-With`.

- `200 { files: [{ name, path, err, msg }] }`, one entry per file in the order sent. `name` is the stored name,
  `path` the file's URL path (`/api/patch/<patchId>/files/<name>`, present when it was stored), `err` a boolean and
  `msg` `"File uploaded successfully."` or why it failed. The SPA adds the `path` of each successful file to the
  patch's `github` and saves the patch (`PUT`); nothing else records the file.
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

Anonymous. Serves a stored source file (`:id` is a patch id or a `tmp-<32 hex>` directory). `200`, the file as
`Content-Type: text/plain; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`,
`Content-Security-Policy: sandbox`: never as HTML or script, whatever it contains. `404 "File not found."` for an
unknown file or a name that is not `[A-Za-z0-9._-]` (no dot-files, no path); `400 "Invalid patch ID."`. This replaces
`/wp-content/uploads/patch-files/<dir>/<file>`; the SPA fetches it to show the code.

### Author profile: `/users/:wpUserId`

A user may add an optional **blurb**, **website**, **SoundCloud** and **Bandcamp** links and **avatar** to their own profile (the SPA's My Patches page has the form).
They are stored on the user and returned with the author: by `GET /me`, `GET /authors`, the `author` of `GET /patch/...`
and `GET /users/:wpUserId`. Only those that are set are returned. `:wpUserId` is a positive integer (`400 "Invalid user ID."`
otherwise). A write is for **the user themselves only**: `401 "Access denied."` anonymous, `401 "You are not authorized to
edit this profile."` for anybody else, administrators included. Writes need `X-Requested-With`.

- Blurb: plain text (never interpreted as markup), trimmed, at most 500 characters, no control characters other than
  newlines. Website: an `http://` or `https://` URL, at most 255 characters, no user name or password, no spaces or
  `<>"'\`.
- SoundCloud (`soundcloud`) and Bandcamp (`bandcamp`) links: an `https://` URL (lower-case scheme; `http://` is refused), at
  most 255 characters, no user name or password, no port, no spaces or `<>"'\`, and the host must be exactly
  `soundcloud.com` or `www.soundcloud.com` (SoundCloud), or `bandcamp.com` or a subdomain of it such as `artist.bandcamp.com`
  (Bandcamp). Lookalikes (`evilsoundcloud.com`, `soundcloud.com.evil.org`) and userinfo tricks
  (`https://soundcloud.com@evil.org`) are refused. Empty or `null` clears the field.
  A bad value is `400 { type: "not_valid", field: "blurb"|"website"|"soundcloud"|"bandcamp"|"avatar", message }`.
- Avatar: a PNG, JPEG, GIF or WebP image of at most 200000 bytes (`UPLOAD_MAX_AVATAR_BYTES`), recognised by its first
  bytes, not by its name or the type the client sends (so no SVG or HTML). Stored as `UPLOAD_PATH/avatars/<wpUserId>-<hex>.<ext>`;
  a new avatar replaces the old file. `avatarUrl` is `/api/users/<wpUserId>/avatar?v=<version>`.

#### `GET /users/:wpUserId`

Anonymous. `200 { success: true, result: { wpUserId, name, blurb?, website?, soundcloud?, bandcamp?, avatarUrl? } }`; `404 "User not found."`.

#### `PUT /users/:wpUserId/profile`

Body `{ blurb?, website?, soundcloud?, bandcamp? }`. Only the fields present change; an empty string or `null` clears one. Other fields are ignored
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

### Device runs and stats (DEL11)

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
left out. A run never blocks or changes publishing (DEL10).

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

### `GET /authors`, `GET /tags`

Anonymous. `200 { success: true, count, result }`.
Query `onlyForPublicPatches`: default true; `0` or `false` includes unpublished patches.

- `/authors`: `[{ name, wordpressId?, blurb?, website?, soundcloud?, bandcamp?, avatarUrl? }]`, sorted by `name` ignoring case. Authors with a `wordpressId` get their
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
- **On-demand OWL3 build.** `platform=OWL3` with no OWL3 build: a signed-in user's request queues a compile and is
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

- **On-demand** (`lib/build-queue.js`): above. At most `BUILD_QUEUE_CONCURRENCY` (default 1) at once, so a slot stays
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
| `BUILD_QUEUE_CONCURRENCY`, `BUILD_QUEUE_RETRY_SECONDS`, `BUILD_QUEUE_MAX_ATTEMPTS`, `BUILD_QUEUE_FAILURE_COOLDOWN` | On-demand OWL3 builds: simultaneous compiles (1, at most 2), wait after a busy compiler (60), attempts (5), seconds before a failed patch is queued again (600). |
| `BACKGROUND_BUILDS`, `BACKGROUND_BUILD_WINDOW`, `BACKGROUND_BUILD_PER_NIGHT`, `BACKGROUND_BUILD_IDLE_MINUTES`, `BACKGROUND_BUILD_TICK_SECONDS`, `BACKGROUND_BUILD_RETRY_DAYS` | The background OWL3 queue: off, `02:00-06:00` UTC, 20, 10, 60, 30. |
| `RUNS_RATE_LIMIT`, `RUNS_RATE_WINDOW_SECONDS` | `POST /runs` requests allowed per user per window (60; 0 is no limit) and the window's length (3600). |
| `SYSEX_PATH`, `JS_PATH`, `C_PATH`, `JS_BUILD_TYPE` | Where builds are stored (`JS_BUILD_TYPE` `min`, the default, or `js`). |
| `GITHUB_API_URL` | GitHub's API, for GitHub-hosted sources (default `https://api.github.com`; tests point it at a stub). |

Removed: `WORDPRESS_*`, `PATCH_UPLOAD_SECRET`, `JWT_SECRET`, `API_KEY`, `PATCH_SOURCE_URL_FRAGMENT`,
`PATCH_FILES_SOURCE_PATH`, `PATCH_BUILDER_PATH`, `HEAVY_BUILD_SCRIPT_PATH`, `BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`.

Collections: patches (`MONGO_COLLECTION`), `builds` (build records), `buildqueue` (the background queue's count per night), `users`, `sessions` (unique `sidHash`, TTL on `lastSeen`), `loginstates`
(TTL ten minutes). The API creates their indexes at start (`wpUserId` is unique).
