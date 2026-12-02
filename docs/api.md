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
  createdAt }`. `wpUserId` is the number that `author.wordpressId` and `starList.userId` hold.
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

`200 { loggedIn: false }`, or `200 { loggedIn: true, id, wpUserId, displayName, isAdmin }` (`id` is the user's `_id`
as a string). Never cached (`Cache-Control: no-store`). It replaces `admin-ajax.php?action=owl-get-current-user-info`: the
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
| `cycles`, `bytes` | integer ≥ 0 | Must already be integers (no rounding). |
| `creationTimeUtc` | integer | Milliseconds since the epoch. |
| `published` | boolean | `'0'` and anything falsy → false, other values → true. |
| `downloadCount` | integer ≥ 0 | Incremented by SysEx downloads. |
| `starList` | array | `[{ userId: <wpUserId>, timeStamp: <ms> }]`. |

Responses for a single patch add, computed on read (not stored):

- `author.name`: the `displayName` of the user whose `wpUserId` is `author.wordpressId`, when there is one (read from the `users` collection; nothing external is called).
- `sysExAvailable`, `jsAvailable`, `cAvailable` (booleans) and, when true, `sysExLastUpdated`, `jsLastUpdated`,
  `cLastUpdated` (dates): which builds exist on disk.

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
  body sends. `published` is still taken from the body. See "Policy (b)".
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

- `/authors`: `[{ name, wordpressId? }]`, sorted by `name` ignoring case. Authors with a `wordpressId` get their
  `displayName` from `users` (an author with no user is left out, as one WordPress did not know was); the others are
  listed by their stored name.
- `/tags`: `[string]`, each tag once, sorted ignoring case.

### `GET /builds/:id`

Anonymous. Downloads a build of a patch. Query:
- `format`: `sysex` (default, alias `syx`), `js` or `c`. Anything else is `500 "Invalid format."`.
- `download`: unless it is `0` or `false`, the file is sent as an attachment
  (`Content-Disposition: attachment; filename=<seoName>.syx|.min.js|.js|.zip`). `download=0` serves it inline;
  the SPA loads the JS build that way as a script, with `cachebust=<ms>`, and loads SysEx into a device with
  `format=sysex&download=1`.
- Content types: SysEx `application/octet-stream`, JS `text/javascript`, C `application/zip`.
- A SysEx download that is an attachment increments `downloadCount`.
- `400 "Invalid patch ID."`, `404 "Patch not found."`, `404 "Build file not available for this patch (in <format> format)."`.

Files come from `SYSEX_PATH/<seoName>.syx`, `JS_PATH/<seoName>[.min].js` (`.min` unless `JS_BUILD_TYPE=js`) and
`C_PATH/<patchId>/<seoName>.zip`, where `PUT /builds/:id` stores them (the PHP builder's layout, so older builds keep
working).

### `PUT /builds/:id`

Compile the patch. Optional body `{ format: 'sysex'|'js'|'c' }`. The owner or an admin; otherwise
`401 "You are not authorized to compile this patch."`. Anonymous `401 "Access denied."`. `400 "Invalid patch ID."`, `404 "Patch not found."`, `500 "Invalid format."`.
A `pdlang` patch (stored type, any case) is `501 { success: false, status: 501, message: "A pdlang patch has no
device build yet." }`, for every format, and the compiler is not called: the compiler service has no pdlang
toolchain; the pd-editor compiles pdlang in the browser. `GET /builds/:id` is unchanged.

The API sends the patch to the compiler service (`compiler/README.md`, `POST <COMPILER_URL>/compile`;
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
- **Outputs** of a successful compile are written (to a temporary name, then renamed) to `SYSEX_PATH/<seoName>.syx`
  (`sysex`), `JS_PATH/<seoName>.min.js` (`web`) and, for any output named `*.zip`, `C_PATH/<patchId>/<seoName>.zip`.
  A wanted output that is missing turns the answer into a failure (`"The compiler returned no <target> build.\n"`
  appended to `stderr`). A failed compile leaves the previous builds alone.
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
| `NODE_ENV`, `API_PORT`, `MONGO_CONNECTION_STRING`, `MONGO_COLLECTION` | As before. |
| `COMPILER_URL` | The compiler service (default `http://compiler:8080`). |
| `COMPILE_TIMEOUT`, `COMPILER_CLIENT_TIMEOUT` | The compiler's time-out (180 s, set it to the service's) and the API's (default + 30 s; must be longer). |
| `SYSEX_PATH`, `JS_PATH`, `C_PATH`, `JS_BUILD_TYPE` | Where builds are stored (`JS_BUILD_TYPE` `min`, the default, or `js`). |
| `GITHUB_API_URL` | GitHub's API, for GitHub-hosted sources (default `https://api.github.com`; tests point it at a stub). |
| `PDLANG_COMPILER_URL` | The pd-editor's pdlang compile service behind `/compile` (empty, the default: the proxy answers `503`). In the compose stacks, `http://127.0.0.1:8741` with the `pdlang` profile (`deploy/README.md`). |
| `PDLANG_COMPILER_MAX_BODY`, `PDLANG_COMPILER_TIMEOUT` | The proxy's body limit (4194304 bytes, the service's) and time-out (45 s). |

Removed: `WORDPRESS_*`, `PATCH_UPLOAD_SECRET`, `JWT_SECRET`, `API_KEY`, `PATCH_SOURCE_URL_FRAGMENT`,
`PATCH_FILES_SOURCE_PATH`, `PATCH_BUILDER_PATH`, `HEAVY_BUILD_SCRIPT_PATH`, `BUILD_SOURCE_PATH`, `BUILD_TEMP_PATH`.

Collections: patches (`MONGO_COLLECTION`), `users`, `sessions` (unique `sidHash`, TTL on `lastSeen`), `loginstates`
(TTL ten minutes). The API creates their indexes at start (`wpUserId` is unique).
