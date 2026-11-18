# compiler

The patch compiler (GOALS.md DEL4, PLAN.md PH3): the published OwlProgram toolchain image with a
small HTTP service on top. Sources and metadata in; logs and build outputs out. It replaces
`patch-builder.php`. This is the PH3 skeleton: the C++ path works end to end; the other
compilation types, the compile matrix and the API side are still to come (see "Not done yet").

## Files

- `image.conf`: the pinned OwlProgram image (by digest), the OwlProgram commit it was built from,
  and the name of the compiler image built on it.
- `Dockerfile`, `build.sh`: the compiler image. `compiler/build.sh` pulls the pinned image if it is
  missing and builds `opl-compiler:<version>` on it. Never build OwlProgram's own Dockerfile.
- `src/`: the service. Plain Node, no npm packages; it runs on the image's own Node (emsdk's
  12.18), so it avoids syntax newer than that (`?.`, `??`).
  - `server.js`: HTTP, the concurrency limit; `request.js`: validation and make arguments;
    `types.js`: one entry per compilation type; `names.js`, `metadata.js`: names for make and
    for C; `compile.js`: one job; `run.js`: a command with a time-out; `config.js`.
- `test/`: `unit.test.js` (`node --test compiler/test/unit.test.js`, offline, with
  `fake-make.sh`), `compile-check.sh` (the gate check, `ci/quick.d/70-compile-cpp.sh`),
  `syx.js` (OWL sysex checker), `webjs.js` (runs a web build without a browser), `post.js` (a
  client run inside the container), `fixtures/Gain` (a two-file C++ patch).

## The image

`image.conf` pins `ghcr.io/rebeltechnology/owlprogram@sha256:1feb17cd…cd2d`: `owl2` and `latest`
on 2026-11-18, built by OwlProgram's `docker-publish.yml` from `master` `e7f70b50`, which has the
linker fix `60f44ab`. `PLATFORM=OWL2` is baked into that image's libraries. A later image only
when the operator asks or a fix needs it; record its digest and commit in `image.conf`.

On top of it the compiler image adds a user `owl` (uid 10001) and the service. The toolchain
stays root-owned; `owl` writes only `/jobs` and emscripten's cache (emcc locks it on every run;
it is filled in the image, nothing is downloaded).

Run it with no network, no capabilities and a tmpfs for the jobs, as `compile-check.sh` does:

    docker run -d --name <name> --network none --cap-drop ALL --security-opt no-new-privileges \
      --memory 2g --pids-limit 512 --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
      opl-compiler:0.1.0

In compose (PH4, DEL5) it sits on an internal network with the API only, with no published port.

## HTTP

`GET /health`: `{"ok": true, "running": 0, "maxConcurrent": 2, "timeoutS": 180}`.

`POST /compile`, `Content-Type: application/json`:

```json
{
  "name": "Gain",
  "compilationType": "cpp",
  "inputs": 2,
  "outputs": 2,
  "parameters": [{ "id": 0, "name": "Gain", "io": "input", "type": "float" }],
  "files": [{ "name": "GainPatch.hpp", "content": "<base64>" }, { "name": "GainCurve.h", "content": "<base64>" }],
  "main": "GainPatch.hpp",
  "targets": ["sysex", "web"]
}
```

- `compilationType` defaults to `cpp`; `inputs`/`outputs` to 2 (0 to 16); `main` to the first
  file (as `patch-builder.php` did); `targets` to both. `parameters` are the patch's, as the API
  stores them (`id` a number; buttons, `type: "bool"`, from 80).
- The answer is the shape the SPA already reads from `POST /builds/:id`, plus the outputs:

```json
{
  "success": true,
  "message": "Compilation succeeded.",
  "status": 200,
  "stdout": "Building patch Gain\n...",
  "stderr": "",
  "outputs": {
    "sysex": { "name": "patch.syx", "size": 8320, "content": "<base64>" },
    "web": { "name": "patch.min.js", "size": 47670, "content": "<base64>" }
  },
  "durationMs": 3046
}
```

- A compile error or a time-out is HTTP 200 with `success: false`, the compiler's output in
  `stdout`/`stderr` and no `outputs`, as the live API answers it.
- `400` a bad request (unsafe file name, extension not allowed for the type, bad numbers, no
  files...), `413` a file over 256 kB or a body over 16 MB, `415` not JSON, `501` a compilation type
  not wired yet, `503` (with `Retry-After`) when `COMPILER_MAX_CONCURRENT` compiles are running.

## Configuration

Environment variables (defaults in `src/config.js` and the Dockerfile):

| Variable | Default | |
|---|---|---|
| `COMPILE_TIMEOUT` | `180` | seconds per compile; the service refuses to start below `80` (the live server's time-out). Every proxy and client time-out in front of it must be longer. |
| `COMPILER_MAX_CONCURRENT` | `2` | compiles at once; one more gets `503` |
| `COMPILER_PORT` | `8080` | |
| `COMPILER_MAX_FILE`, `COMPILER_MAX_FILES`, `COMPILER_MAX_BODY` | 256 kB, 32, 16 MB | |
| `COMPILER_KEEP_JOBS` | unset | `1` keeps job directories (debugging) |

## How a compile runs, and why it is safe

- Each job gets `/jobs/<random>/` with `src/` (the files, written with `O_EXCL` under names
  `request.js` allows: letters, digits, `_`, `.`, `-`, no leading dot or dash, no `..`) and
  `build/` (make's `BUILD`, with `Source/metadata.h`). The directory is removed afterwards.
- make runs in `/owl` with an argument array, no shell, and an environment of its own (no request
  data). A time-out kills make's whole process group.
- OwlProgram's recipes still paste `PATCHNAME` into shell commands and make expands `$` in
  command-line values, so the name make gets is the patch name with every character outside
  `A-Za-z0-9_.+-` replaced by `_` (a space too: the Makefile's unquoted `printf` would split it).
  The real name goes only into `metadata.h`, as an escaped C string (`names.cString`: quotes,
  backslashes, `?`, and every non-printable or non-ASCII byte as octal escapes). The same goes for
  parameter names. So `My Patch` shows as `My_Patch` where OwlProgram uses `PATCHNAME` (the web
  build's patch name, the device's program name); PH3's compile matrix decides whether that
  needs an OwlProgram change.
- The main file's base name is the patch class, so it must be a C identifier.

## web.mk's minifier

`make minify` calls `Tools/node_modules/uglify-js/bin/uglifyjs`, which the published OwlProgram
image does not install (the live server had it). The service passes
`UGLIFYJS=/opt/emsdk/upstream/emscripten/node_modules/terser/bin/terser`: emscripten's own copy of
terser, which takes the same `-o OUT IN` and without `-c`/`-m` does the same whitespace-only
minification. `COMPILER_MINIFIER` overrides it. Installing uglify-js in OwlProgram's image would
make this unnecessary.

## The gate check

`ci/quick.d/70-compile-cpp.sh` runs `compiler/test/compile-check.sh`: the unit tests, the image
build (cached), one container (named `$LOOP_SESSION-compiler`, no network, removed on exit), the
Gain fixture compiled (`.syx` framing, header, length and CRC-32 as FirmwareSender writes them;
the `.min.js` loaded in a VM, its patch and parameter names, finite and non-silent output for a
sine input), and a syntax error (HTTP 200, `success: false`, the compiler's error). About 10 s
with the images present; the first run pulls the OwlProgram image (about 5 GB).

## Not done yet (PH3)

- The other compilation types: `faust`, `pd`/`heavy` (Heavy C `.zip`), `gen`, `soul`,
  `maximilian`. Each is an entry in `src/types.js` (extensions, main file, make variables);
  `patch-builder.php` and the API's `lib/patch-build-heavy.js` show what each needs.
- The compile matrix (`test/compile-matrix.sh`, matrices A, B, C) in `ci/full.d`, the browser
  preview check and the hardware sample for the operator.
- Time-out and concurrency tuning against real patches.
- The API side: send the files, store the outputs, keep the response the SPA shows; remove
  `patch-builder.php` and the API's patch-builder settings.
- A read-only root file system (needs emscripten's cache moved to a writable volume).
