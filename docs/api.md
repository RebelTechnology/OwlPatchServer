# API contract

What the patch library API does today, as the SPA (`spa/src/actions`, `spa/src/containers`) and the WordPress
theme use it, and what changes in PH2 (DEL2, DEL3). Everything under "Endpoints" is pinned by the Vitest tests in
`api/test/`; a test name usually matches a sentence here. Section "Target changes" is a proposal, with two points
marked **Decision for the operator**.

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

### Authentication today

There are three ways to be authenticated. A request is tried against them in this order; the first that succeeds
sets the user for the request. A failed attempt is silent (the request continues anonymous) except an expired
token.

1. **WordPress cookie.** A cookie named `wordpress_logged_in_*` (sent by the browser; the SPA uses
   `credentials: 'same-origin'`), or `credentials: { type: 'wp', cookie: '<value>' }` in the JSON body (used by
   the WordPress upload plugin, which calls the API on behalf of the logged-in user). The API asks WordPress over
   XML-RPC (`owl.validateAuthCookie`, then `owl.getUserInfo`) and gets the user's `id`, `display_name` and
   `admin` flag. User kind: **WordPress user**, with `wpUserId` and `wpAdmin`.
2. **Bearer token.** `Authorization: Bearer <JWT>`, signed with `JWT_SECRET`, valid for two weeks after its
   `iat` (`401 "auth: Token expired!"`). Obtained from `POST /session` with the API key. User kind: **API user**
   (author name `API user`), for external tools; it can create patches and upload sources to patches it created.
3. Anonymous.

"Admin" below means a WordPress user whose WordPress role is administrator.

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
| `github` | array of string | Source file URLs (the name is historical). Each is a GitHub blob URL (`https://github.com/<o>/<r>/blob/<branch>/<path>`) or a file on a RebelTech host under `/wp-content/uploads/patch-files/<dir>/<file>`; other hosts and protocols are refused. |
| `cycles`, `bytes` | integer ≥ 0 | Must already be integers (no rounding). |
| `creationTimeUtc` | integer | Milliseconds since the epoch. |
| `published` | boolean | `'0'` and anything falsy → false, other values → true. |
| `downloadCount` | integer ≥ 0 | Incremented by SysEx downloads. |
| `starList` | array | `[{ userId: <WordPress user id>, timeStamp: <ms> }]`. |

Responses for a single patch add, computed on read (not stored):

- `author.name`: the WordPress display name when `author.wordpressId` is set.
- `sysExAvailable`, `jsAvailable`, `cAvailable` (booleans) and, when true, `sysExLastUpdated`, `jsLastUpdated`,
  `cLastUpdated` (dates): which builds exist on disk.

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

"WP user" is a WordPress user, "API user" is the Bearer token. Anonymous means no valid authentication.

### `GET /patches`

Anonymous. Lists patches, sorted by name ignoring case.
Query filters (strings, exact match): `author.name`, `author.wordpressId` (digits). Others are ignored.

`200 { success: true, count, result: [<summary>] }`. **All** patches are listed, including unpublished ones (a
FIXME in the route): the SPA shows "My patches" by filtering this list in the browser (`author.name` equals the
user's display name or `author.wordpressId` equals the user's id).

### `GET /patch/:id` and `GET /patch/?seoName=<seoName>`

Anonymous. `200 { success: true, result: <patch> }`.
- `404 "Patch not found."` for an unknown id or seoName.
- `GET /patch/` without a string `seoName` is `500 { message: "Invalid seoName.", status: 500 }` (no `success`).
- `GET /patch/:id` with a malformed id is `500` (the id is cast by the database driver before lookup; not
  specific to this route).
- The SPA only calls the `seoName` form and treats a `404` as "patch not found".

### `POST /patches`

Create a patch. Body `{ patch: {…} }` (and optionally `credentials`).

- Anonymous: `401 "Access denied."`.
- Author: for a WP user the author is `{ wordpressId: <the user's id> }`, whatever the body says. For an API
  user it is `{ name: "API user" }`, and `creationTimeUtc`, `published` and `downloadCount` are ignored.
  **An admin cannot choose the author:** the route replaces `author` with an empty object when the admin sends
  an `author.wordpressId`, and validation then answers `400 "Illegal author schema (1)."` (an admin sending no
  author is the author). See "Target changes".
- `creationTimeUtc` is the time of the request, except that an admin may set it.
- Missing `name` → `untitled-<hex>`. Missing `patch` entirely creates such an unnamed draft.
- Default values and field cleaning as in the table above; unknown fields are dropped. Not restricted today for
  WP users: `downloadCount`, `starList` and `published` are taken from the body.
- `200 { success: true, message: "New patch saved.", patch: <patch as stored>, _id, seoName, url }`, where `url`
  is `<WORDPRESS_BASE_URL>/patch-library/patch/<seoName>`.
- `400` validation errors, `400 "Patch name already taken."`.

### `PUT /patch/:id`

Replace a patch. Body `{ patch: {…} }`; **the patch to update is `patch._id` from the body**, the id in the URL
is not used. All fields are replaced: stored fields missing from the body are removed (defaults are re-applied).
`author` must be in the body (required by validation).

- Anonymous: `401 "Access denied (1)."`. API user: `401 "Access denied (2)."`.
- Not the owner and not an admin: `401 "You are not authorized to edit this patch."`. Owner means
  `patch.author.wordpressId` equals the user's id.
- A non-admin's `author` is set to themselves and `creationTimeUtc` is kept. An admin's `author` is trusted
  as sent (no check that the user exists), and `creationTimeUtc` is kept when the admin sends none.
- `400 "Patch not found!"` when `_id` matches nothing; `400` validation errors (also a missing or non-string
  `name`); `400 "Patch name already taken."` (the patch's own name does not count).
- `200 { success: true, message: "Patch updated.", patch: <patch, as GET returns it>, _id, seoName }`. The SPA
  compares `seoName` with the old one and rewrites the URL.

### `DELETE /patch/:id`

- Anonymous: `401 "Access denied (1)."`. API user: `401 "Access denied (2)."`.
- `400 "Invalid patch ID."`, `404 "Patch not found."`, `401 "You are not authorized to delete this patch."` (not
  owner, not admin).
- `200 { success: true, message: "Patch deleted successfully." }`. Uploaded source files are not removed by the
  API (see "WordPress endpoints the SPA calls": the WordPress plugin has a delete action that nothing calls).

### `POST /patch/:id/star`, `DELETE /patch/:id/star`

Star or unstar the patch for the current user; the SPA sends no body (`Content-Type: application/json`).
WP users only: anonymous `401 "Access denied (1)."`, API user `401 "Access denied (2)."`.

- `POST`: `200 { success: true, result: { userId, timeStamp } }`. A user has at most one star per patch (a second
  `POST` changes nothing). A patch id that does not exist also answers `200` (nothing is stored).
- `DELETE`: `200 { success: true }`, also when there was no star.
- A malformed id is `500 "Internal error."`.
- `userId` is the WordPress user id (`currentUser.ID` in the SPA).

### `POST /patch/:id/sources` (API user only)

Uploads source files for a patch created by the API user, to WordPress, and appends their URLs to `github`.
Body `{ files: [{ name, data: <base64> }] }`.

- Anonymous `401 "Access denied (1)."`; WP user `401 "Access denied (2)."`; patch not created by the API user
  (`author.name` is not `API user`) `401 "Access denied (3)."`.
- `400` `Invalid patch ID.`, `No files specified.`, `Invalid file name.`, `Invalid file data.`, `Patch not found.`.
- `200 { success: true, message: "Success.", successfulUploads: [name], failedUploads: [] }`; if some files
  failed `400 { success: false, message: "Some files could not be uploaded.", … }`; if all failed
  `400 { message: "Error uploading source file(s).", … }`. The URL recorded for a file is
  `<WORDPRESS_BASE_URL>/wp-content/uploads/patch-files/<patchId>/<name>`, without duplicates.
- Not used by the SPA (WP users upload through WordPress, below). The size and extension limits are WordPress's.

### `GET /authors`, `GET /tags`

Anonymous. `200 { success: true, count, result }`.
Query `onlyForPublicPatches`: default true; `0` or `false` includes unpublished patches.

- `/authors`: `[{ name, wordpressId? }]`, sorted by `name` ignoring case. Authors with a `wordpressId` get their
  WordPress display name (one XML-RPC call for all of them); the others are listed by their stored name.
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

Files come from `SYSEX_PATH/<seoName>.syx`, `JS_PATH/<seoName>[.min].js` (`.min` when `JS_BUILD_TYPE=min`) and
`C_PATH/<patchId>/<seoName>.zip`.

### `PUT /builds/:id`

Compile the patch. Optional body `{ format: 'sysex'|'js'|'c' }`. WP user (owner or admin) or API user (patch
created by the API user); otherwise `401 "You are not authorized to compile this patch."`. Anonymous
`401 "Access denied."`. `400 "Invalid patch ID."`, `404 "Patch not found."`, `500 "Invalid format."`.

Runs the PHP patch builder (or the Heavy script for `compilationType: heavy`) as a child process and answers
`200 { success: <bool>, message: "Compilation succeeded."|"Compilation failed.", stdout, stderr, status: 200 }`.
A failed compilation is still HTTP 200 with `success: false`; the SPA shows both logs in a dialog and, on
success, reloads the patch and its JS build. PH3 replaces the build step; the response shape stays.

### `POST /session`

Body `{ nonce: string, apiKeyHash: string }`, where `apiKeyHash` is the hex SHA-256 of `nonce + API_KEY`.
`200 { success: true, message: "Authenticated.", token: <JWT> }`; `400` for a missing or non-string field;
`401 "Unauthorized"` for a wrong hash. The SPA does not use it. Removed in PH2.

## WordPress endpoints the SPA calls today

The SPA also talks to WordPress (`admin-ajax.php`) for the things below. DEL3 requires none of them to remain in
`spa/`, so the API must provide each (see "Target changes").

| Call | Purpose |
| --- | --- |
| `GET /wp-admin/admin-ajax.php?action=owl-get-current-user-info` (cookie) | Current user: `{ status: 200, result: { loggedIn, isAdmin, ID, display_name, user_login } }`. The SPA keeps it as `currentUser`: `ID` is the author id and the star `userId`, `isAdmin` enables editing every patch, `loggedIn` decides what the "My Patches" link does (`login` route when not). |
| `POST /wp-admin/admin-ajax.php`, form `action=owl-patch-file-upload`, `files[]`, and `patchId` (existing patch) or `fileUploadToken` (new patch) | Source upload. Answers `{ files: [{ name, path, err, msg }] }`, or `{ err: true, msg }` for a refused request. `path` is `<patchId or tmp-<hash>>/<name>`; the SPA prefixes `/wp-content/uploads/patch-files/` to get the URL it stores in `github`. A new patch's files go to a `tmp-` directory. |
| `GET /wp-admin/admin-ajax.php?action=owl-patch-file-cleanup&patchId=<id>` | Called after each save. Moves files from `tmp-*` to `<patchId>/` (the plugin then calls `PUT /patch/:id` with the user's cookie to rewrite the URLs) and deletes files no longer listed in `github`. |
| `GET /wp-content/uploads/patch-files/<dir>/<file>` | Source download, fetched by the SPA to show the code. |
| `GET https://api.github.com/repos/<o>/<r>/contents/<path>?ref=<branch>` | Source files kept on GitHub. Stays (third party). |

Upload limits (`owl-patch-uploader.php`): at most 256000 bytes per file (`File is too large.`); extension, compared
case-sensitively, one of `c h cc cpp hpp s pd dsp maxproj maxpat gendsp genexpr soul soulpatch` (`File
extension not valid.`); PHP files are refused by MIME type (`File type not allowed.`). The SPA renames files
first (`[^a-z0-9.-]` → `_`). Each file is checked on its own, so some can succeed while others fail.

## Quirks kept for now

Behaviour that is wrong or odd but not changed in this baseline; each is covered by a test.

- `GET /patch/` without `seoName` answers `500` and has no `success`; a malformed id on `GET /patch/:id` and the
  star routes answers `500`.
- `PUT /patch/:id` takes the patch from the body and needs `author` in it.
- A published patch given `published: '0'` (string) is checked as published (needs description and
  instructions) and then stored as unpublished.
- `GET /builds/:id?download=` (empty) is an attachment, although the code tries to treat it as inline.
- Any user can set `downloadCount`, `starList` and `published` on create and update; a WP user can overwrite
  their patch's stars and download count with `PUT`.
- The WordPress upload plugin refuses uploads by a non-admin WP user to an existing patch: its
  authorisation check requires `author.type === 'wordpress'`, which the API never stores.
- The SPA's `loadPatchOnDevice` URL has a literal `&amp;` (`?format=sysex&amp;download=1`), so the server sees
  a parameter `amp;download` and uses the default format; it works because `sysex` is the default.

## Target changes (PH2)

Everything above that mentions WordPress, XML-RPC, JWT, the API key or the API user goes. Request and response
shapes of the endpoints the SPA uses stay as they are, except where listed. The SPA calls only the API.

### Authentication

- **OIDC login.** `GET /api/login?provider=<wordpress|google>&returnTo=<path>` starts the authorisation-code flow
  with PKCE (redirect to the provider); `GET /api/login/callback` completes it, creates or updates the user and
  sets the session cookie, then redirects to `returnTo`. The SPA's `login` route is a chooser page linking to
  `/api/login?provider=…`.
- **Session cookie**: opaque id, `HttpOnly`, `Secure`, `SameSite=Lax`, server-side session in Mongo, expires on
  idle. State-changing requests (`POST`, `PUT`, `DELETE`) need either `SameSite=Lax` cookies and a custom header
  (`X-Requested-With`) or a CSRF token; propose the header, which the SPA's fetch wrapper can add.
- **`POST /api/logout`**: ends the session, `204`.
- **`GET /api/me`** replaces `owl-get-current-user-info`: `200 { loggedIn: false }`, or
  `{ loggedIn: true, id, wpUserId, displayName, isAdmin }`. The SPA's `currentUser` maps `ID` to `wpUserId`
  (stars and authors keep using the WordPress id), `display_name` to `displayName`.
- **Users**: a `users` collection `{ _id, wpUserId, displayName, isAdmin, identities: [{ provider, subject }],
  createdAt }`. An existing WordPress user is matched at first login by the `wpUserId` claim of the WordPress
  provider; a Google login with no match gets a new user and a new `wpUserId` allocated above the largest existing
  one, so `author.wordpressId` and `starList.userId` stay unique and valid. `isAdmin` comes from the provider's
  claims on every login (WordPress role), never from the client.
- **Display names** are stored in `users` and read from there, so `GET /authors` and `GET /patch/:id` no longer
  call anything external. `author.wordpressId` keeps meaning `wpUserId`.
- Removed: `/session`, JWT, `API_KEY`, `JWT_SECRET`, the `credentials` body field, the `wordpress_logged_in_*`
  cookie, the XML-RPC client, "API user" and its checks (`POST /patch/:id/sources` by the API user, token
  creation without `published`/`creationTimeUtc`). The `url` in `POST /patches` points at the new site
  (`/patch/<seoName>`, the router moves to `/`).

### Uploads and source downloads

- **`POST /api/patch/:id/files`** (multipart, field `files`; owner or admin) and
  **`POST /api/uploads`** (same, for a patch that does not exist yet; answers a `fileUploadToken` directory the
  SPA hands to `POST /patches`; the API moves the files on save, which makes `owl-patch-file-cleanup`
  unnecessary). Answers `{ files: [{ name, path, err, msg }] }` as today, `path` being the file's URL path.
- Same limits as today, enforced in the API: 256000 bytes, the 14 extensions above (compared in lowercase, which
  also accepts `.CPP`), no `.php`; each file reported on its own. File names are reduced to `[A-Za-z0-9._-]`
  and never contain a path; a file is written below the patch directory only.
- **`GET /api/patch/:id/files/:name`** serves a stored file (`text/plain; charset=utf-8`, `nosniff`,
  `Content-Disposition: inline`), replacing `/wp-content/uploads/patch-files/…`. Stored URLs in `github` are
  rewritten at migration (PH4) from `…/wp-content/uploads/patch-files/<id>/<name>` to this path; the validator
  accepts both forms during the move.
- Deleting a patch deletes its files.

### Decisions for the operator

1. **Who may choose the author of a patch (`POST /patches`, `PUT /patch/:id`)?** Today an admin can set any
   `author.wordpressId` on `PUT` without a check, and `POST` was meant to allow it (comments and the legacy
   form) but rejects it, because it overwrites `author` with an empty object. The security impact is
   impersonation: a patch carrying another user's `wordpressId` is shown as theirs and they can edit and delete
   it. Admins already can edit and delete any patch, so the extra exposure is attribution, not access.
   **Proposal:** only an admin may set an author, only to a `wpUserId` that exists in `users`
   (`400 field: author` otherwise), on both `POST` and `PUT`; everyone else always gets themselves. This fixes
   the `POST` that cannot work today and closes the unchecked `PUT`. **Alternative:** never accept an author
   from the body (admins reassign through the database), which is simpler and loses a feature the legacy form
   had. This baseline keeps today's behaviour (documented and tested above) until the operator chooses.
2. **Fields a user may set.** `downloadCount`, `starList`, `published` and `creationTimeUtc` are accepted from
   any WP user today. **Proposal:** the server owns `downloadCount` and `starList` (changed only by downloads
   and the star endpoints) and `creationTimeUtc` (admin-settable for the migration only); `published` stays
   user-settable. Impact today: a user can forge stars and download counts on their own patch, or wipe them. This
   changes what `PUT` accepts but not what the SPA sends (the SPA sends back the values it read), so it is safe
   to apply in PH2 unless the operator wants the old leniency.

### Other changes

- **Private patches**: `GET /patches` lists unpublished patches to everyone (a FIXME today). **Proposal:** list
  only published patches, plus the caller's own and, for admins, all; same for `GET /patch/:id`. The SPA's
  "My patches" then works from the server's list. (Behaviour change: needs the operator's agreement because a
  public site currently exposes drafts; classed as a bug fix in `docs/bugfixes.md` once done.)
- **Stars**: take the user from the session; `userId` is `wpUserId`; unknown patch id answers `404`; malformed id
  `400`.
- **Errors**: malformed ids answer `400 "Invalid patch ID."` on every route (today `500` on some), and
  `GET /patch/` without `seoName` answers `400` in the standard error shape.
- **Config**: `WORDPRESS_*`, `PATCH_UPLOAD_SECRET`, `JWT_SECRET`, `API_KEY` and `PATCH_SOURCE_URL_FRAGMENT` are
  replaced by OIDC provider settings (issuer, client id and secret per provider), a session secret, and the
  upload directory.
- **Builds** (`/builds`) keep their shape; PH3 moves the compile step to the compiler service, and the
  `child_process` calls and the PHP builder go.
