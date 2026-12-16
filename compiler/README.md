# compiler

The patch compiler: the published OwlProgram toolchain image with a
small HTTP service on top. Sources and metadata in; logs and build outputs out. It replaces
`patch-builder.php`. Every compilation type is wired and the compile matrix (A, B and C) passes; the
API side and the hardware sample are still to come (see "Not done yet").

## Files

- `image.conf`: one pinned OwlProgram image per platform (OWL2, OWL3; by digest), the OwlProgram
  commit each was built from, the names of the compiler images built on them, and the image used
  before the platforms existed (`LEGACY_OWL2_*`, what an old build without a record was made with).
- `Dockerfile`, `build.sh`: the compiler image. `compiler/build.sh [OWL2|OWL3]` (default OWL2) pulls
  that platform's pinned image if it is missing and builds `opl-compiler:<version>-owl2|-owl3` on it.
  Never build OwlProgram's own Dockerfile.
- `src/`: the service. Plain Node, no npm packages; it runs on the image's own Node (emsdk's
  12.18), so it avoids syntax newer than that (`?.`, `??`).
  - `server.js`: HTTP, the concurrency limit; `request.js`: validation and make arguments;
    `types.js`: one entry per compilation type; `names.js`, `metadata.js`: names for make and
    for C; `compile.js`: one job; `heavy.js`, `zipdir.py`: the Heavy C export; `run.js`: a command
    with a time-out; `config.js`.
- `test/`: `unit.test.js` (`node --test compiler/test/unit.test.js`, offline, with
  `fake-make.sh`), `compile-check.sh` (the quick gate check, `ci/quick.d/70-compile-cpp.sh`),
  `compile-matrix.sh` and `matrix.js` (the compile matrix, `ci/full.d/71-compile-matrix.sh` for
  A and C, `ci/full.d/74-compile-matrix-b.sh` for B), `matrix-b.js` (matrix B's table as requests),
  `syx.js` (OWL sysex checker), `webjs.js` (runs a web build without a browser), `post.js` (a
  client run inside the container), `slow-make.sh` (the time-out case), `fixtures/` (see "The
  compile matrix").

## The images: one per platform

Each platform has its own compiler service and its own pinned image. Since v24.2 OwlProgram
publishes one image with the libraries of every platform (tagged `v24.2-owl1` .. `-owl3` alike), so
the two images are built from the same base. `image.conf` pins two local images, by image id: the
image OwlProgram's `docker-publish.yml` built from the `v24.2` release (`1329151d`, 2026-12-15;
`OWLPROGRAM_BASE_*` in `image.conf`) with hvcc's two c2owl templates replaced by the upstream fix `be7acce4` (docs/install.md,
"The compiler image", says how to rebuild them):

| Platform | Image | Compiler image | Service (compose) |
|---|---|---|---|
| OWL2 | `owlprogram-local:v24.2-hvccfix-owl2` (`sha256:7a224759…ff17`) | `opl-compiler:0.3.0-owl2` | `compiler` |
| OWL3 | `owlprogram-local:v24.2-hvccfix-owl3` (`sha256:7a224759…ff17`) | `opl-compiler:0.3.0-owl3` | `compiler-owl3` |

The Dockerfile takes `OWL_PLATFORM`, `OWLPROGRAM_IMAGE` and `OWLPROGRAM_COMMIT` as build arguments
and keeps them in the environment; the service passes `PLATFORM=<platform>` to make (OwlProgram's
Makefile defaults to OWL2 whatever the libraries were built for), refuses a request whose
`platform` is another one (`400`), and reports all three in `GET /health` and in every compile
answer (`compiler: { platform, image, commit }`), which is what the API records with each build.

Before v24.1 the service ran on `ghcr.io/rebeltechnology/owlprogram@sha256:1feb17cd…cd2d` (`owl2` on
2026-11-18, OwlProgram `master` `e7f70b50`, with the linker fix `60f44ab`); every build made before
then counts as made with that image (`LEGACY_OWL2_*`). A later image only when the operator asks or
a fix needs it; record its digest and commit in `image.conf`.

v24.2 (from v24.1, `a17e2531`) changes nothing the service relies on: the same hvcc 0.17.3 (still
without the c2owl fix), the same web build exports. It fixes many LibSource bugs (delays, filters,
oscillators), makes the C maths functions OWL's fast versions on the device (about 3 KB more RAM per
patch), builds without `-mno-unaligned-access` and builds Heavy patches with `hvcc -p` (OwlProgram's
HISTORY.md). OwlProgram's images are linux/amd64 only; `build.sh` builds for that platform, so it also
works on an arm64 machine under emulation.

What changed with v24.1, for the service and its checks:

- hvcc is Wasted Audio's hvcc 0.17.3 (Python 3, the `hvcc` command, installed with pipx under
  `/root/.local`), no longer Enzien's `Tools/hvcc/hvcc.py` on python2.7. The Heavy C export runs
  `hvcc` (`COMPILER_HVCC`) with the generators it still has (`c`, `unity`, `wwise`, `pdext`; `bela`
  and `fabric` are gone). `/root` is `0700` in the image, so the Dockerfile gives others search
  permission on it (`o+x`, no listing) so that `owl` can run hvcc.
- hvcc 0.17.3's OWL generator fails on classic `[r Channel-A]` parameters (`c2owl: unsupported
  operand type(s) for -: 'NoneType' and 'int'`): most Pd patches in the library. The local images
  have hvcc's upstream fix (see above), so matrix B builds those patches; `imageBug` in
  `test/fixtures/B/patches.json` stays available for a patch that fails only on the pinned image.
- The web build exports `HEAP32` and `HEAPF32` but not `HEAPU32`, and uses `TextDecoder`,
  `TextEncoder` and `performance`: `webjs.js` writes pointers through `HEAP32` (as the SPA's audio
  worklet does) and gives its VM those globals.

On top of it the compiler image adds a user `owl` (uid 10001) and the service. The toolchain
stays root-owned; `owl` writes only `/jobs` and emscripten's cache (emcc locks it on every run;
it is filled in the image, nothing is downloaded).

Run it with no network, no capabilities and a tmpfs for the jobs, as `compile-check.sh` does:

    docker run -d --init --name <name> --network none --cap-drop ALL --security-opt no-new-privileges \
      --memory 2g --pids-limit 512 --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=512m \
      opl-compiler:0.3.0-owl2

`--init` matters: a time-out kills make's process group, and the orphans of a killed make
(`sleep`, a compiler) are re-parented to the container's first process, which for the service is
node and does not reap them, so every time-out would leave zombies and eat into `--pids-limit`. In
compose it sits on an internal network with the API only, with no published port, and
needs `init: true`.

## HTTP

`GET /health`: `{"ok": true, "running": 0, "maxConcurrent": 2, "timeoutS": 180, "platform": "OWL2",
"image": "ghcr.io/rebeltechnology/owlprogram:v24.1-owl2@sha256:…", "commit": "a17e2531…"}`.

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
  "targets": ["sysex", "web"],
  "platform": "OWL2"
}
```

- `compilationType` defaults to `cpp`; `inputs`/`outputs` to 2 (0 to 16); `main` to the first file
  that may be the main file for the type (`patch-builder.php` took the first file); `targets` to
  `["sysex", "web"]`, and for `pd`/`heavy` also `"heavy"`. `parameters` are the patch's, as the API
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
  "compiler": { "platform": "OWL2", "image": "ghcr.io/rebeltechnology/owlprogram:v24.1-owl2@sha256:…", "commit": "a17e2531…" },
  "durationMs": 3046
}
```

- The compilation types (`src/types.js`; the table is the contract):

| `compilationType` | files accepted (extensions) | main file | make variables |
|---|---|---|---|
| `cpp` | `h hh hpp c cc cpp` | `.hpp`, `.h` or `.cpp`, base name a C identifier (the patch class) | `PATCHFILE=`, `PATCHCLASS=` |
| `faust` | `dsp lib h hh hpp` | `.dsp` | `FAUST=<base>` |
| `pd`, `heavy` (the same) | `pd` | `.pd` | `HEAVY=<base>` |
| `gen` | `h hh hpp cpp gendsp genexpr maxpat maxproj` | one of `.h .cpp .gendsp .genexpr .maxpat .maxproj`, base an identifier | `GEN=<base>` |
| `soul` | `soul soulpatch h hpp` | `.soul` or `.soulpatch`, base an identifier | `SOUL=<base>`, `SOULFILE=<main>`, `SOULCLASS=<the [[ main ]] processor or graph>` (an identifier; left to make's default, `<base>`, when none is marked) |
| `maximilian` | `h hh hpp cpp` | `.cpp`, base an identifier | `MAXIMILIAN=<base>` |

  `targets`: `sysex` (`patch.syx`), `web` (`patch.min.js`) and, for `pd`/`heavy` only, `heavy`: the
  Heavy C export, `patch.zip`, the output of hvcc's `c`, `unity`, `wwise`, `bela`, `fabric` and
  `pdext` generators (`compile-heavy.sh` also asked for `vst2`, which fails in this hvcc), holding
  `c/HvHeavy.cpp`. (With v24.1's hvcc: `c`, `unity`, `wwise` and `pdext`.) hvcc runs locally; `patch-builder.php`'s `HEAVYTOKEN` was for an online compiler
  and is not needed. A compile that asks only for `heavy` skips make.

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
| `OWL_PLATFORM`, `OWLPROGRAM_IMAGE`, `OWLPROGRAM_COMMIT` | set by the Dockerfile | the platform the image's libraries are built for (`OWL2` or `OWL3`; anything else and the service does not start) and what it is built on; reported, never read from a request |
| `COMPILER_MAKE`, `COMPILER_HVCC`, `COMPILER_PYTHON3` | `make`, `hvcc`, `python3` | commands the service runs (the matrix's time-out case swaps make for `test/slow-make.sh`); hvcc makes the Heavy export, python3 zips it |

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
  parameter names. So `My Patch` shows as `My_Patch` where OwlProgram uses `PATCHNAME`: the web
  build's patch name and the device's program name. See "Patch names" below.
- The compile time-out covers the whole job (make, then the Heavy export), not each command.
- One file is not written to `src/`: a Maximilian patch's main `.cpp` goes to `build/`, because
  OwlProgram's `web.mk` would compile it a second time on its own (see "Maximilian").
- The main file's base name is the patch class, so it must be a C identifier.

## web.mk's minifier

`make minify` calls `Tools/node_modules/uglify-js/bin/uglifyjs`, which the published OwlProgram
image does not install (the live server had it). The service passes
`UGLIFYJS=/opt/emsdk/upstream/emscripten/node_modules/terser/bin/terser`: emscripten's own copy of
terser, which takes the same `-o OUT IN` and without `-c`/`-m` does the same whitespace-only
minification. `COMPILER_MINIFIER` overrides it. Installing uglify-js in OwlProgram's image would
make this unnecessary.

## Patch names

The compile matrix (`C-names-reach-device`, `C-hostile-patch-names`) shows what happens to a name with
spaces, quotes or non-ASCII characters:

- The web build's patch name (`WEB_getPatchName`) and the device's program name (the `.string` in
  `progname.s`, 23 characters, and the name registered with the patch) are the make name: `My Patch`
  becomes `My_Patch`, `Say "hi"` `Say__hi_`, `Réverb` `R_verb`.
- The real name is only in `metadata.h`, and OwlProgram reads that file only for `gen` patches
  (`GenSource/GenPatch.hpp`, for parameter names). No other type shows it anywhere.
- OwlProgram cannot be given the real name as it is: `Makefile` pastes `$(PATCHNAME)` unquoted into
  `printf '.string "%.23s"\r\n' $(PATCHNAME)`, and `registerpatch.cpp` and the `-DPATCHNAME=` flag in
  `compile.mk` and `web.mk` put it into C source and shell text unescaped.
- The live server had the same limit and was worse: `patch-builder.php` passed the name through
  `escapeshellarg`, so make got `PATCHNAME=My Patch` and the unquoted `printf` wrote two `.string`
  lines; the device saw `My`. A name with a quote or `$` broke the build or the shell.

Matrix B (real patches) shows the same: `Juhana's GVerb` is `Juhana_s_GVerb`,
`Basic "String"` `Basic__String_`, and `Zita Rev1 «Réverbération» 日本` is
`Zita_Rev1__R_verb_ration____` in the web build and, cut to 23 characters,
`Zita_Rev1__R_verb_ratio` on the device. Every one compiles, with a valid `.syx` and web build.

Does the device's program name matter? Only as a label. The device shows it (its display and
the preset list it reports over MIDI), and the SPA's device page shows it as "Loaded Patch" from
that list (`spa/src/containers/OwlControl/OwlControl.js`); nothing in the SPA or the API looks a
patch up by it (the SPA sends and stores patches by slot). The library page shows the real name from the
database. So a mangled program name costs readability on the device, nothing else.

So no OwlProgram change is needed for the matrix (names compile safely, and are more readable on a
device than on the live site), and none was made. Real names on the device would need an OwlProgram
change on its own: a make variable holding a C-escaped name (the service already makes one for
`metadata.h`) used by the four places above, and `"$$PATCHNAME"` in the `printf`. That is a feature,
not a fix, and is left to the operator to ask for.

## Maximilian

`maximilian.mk` writes `#include "<name>.cpp"` into `MaximilianPatch`'s class body, so the patch's
main `.cpp` declares members and defines `setup()` and `play()` (`test/fixtures/Maximilian`).
`compile.mk` leaves that file out of the sources it compiles, but `web.mk` filters the wrong
variable, so the web build compiled it on its own and failed. The service puts the main file in the
job's `build/` directory (on the include path, never globbed) so both builds work with the published
image. An OwlProgram fix would be `PATCH_CPP_SRC := $(filter-out $(PATCHSOURCE)/$(MAXIMILIAN).cpp, ...)` in `web.mk`.

## The compile matrix

`test/compile-matrix.sh` (full gate, `ci/full.d/71-compile-matrix.sh`; about 3 minutes) starts one
container named `$OPL_SESSION-compiler-matrix` (`--init`, no network, no published port), runs
`test/matrix.js` against it and removes it. After the run it checks that `/jobs` is empty and that
nothing was written outside `/jobs` and emscripten's cache. `compile-matrix.sh A` or `C`, or a case
id after that, runs part of it; the outputs are in `build/compile-matrix/out/`.

- **Matrix A**, a known-good patch per type, from OwlProgram's `TestPatches/` (`fixtures/`): `Cpp`
  (CppTest), `Gain` (two files, the main file second), `Faust` (FaustTest.dsp), `Heavy` (HeavyTest.pd,
  once as `pd` and once as `heavy`, with the Heavy export), `Gen` (MIDItestMinMax), `Soul`
  (SineSynth.soul), `Maximilian` (MaxiSine.cpp, written for the matrix: TestPatches has none). The
  generated sources in TestPatches (`FaustPatch.hpp`, `SineSynth.hpp`) are not fixtures: the
  service generates them. Each answer must have `success: true`; the `.syx` must be well formed
  (`syx.js`), the `.min.js` must load, start, show the patch name and the expected parameters and give
  finite, non-silent audio (`webjs.js`; the Faust patch gets its button pressed, the Soul synth a MIDI
  note), the Heavy zip must hold `c/HvHeavy.cpp`.
- **Matrix C**, failures: a syntax error (cpp, faust, pd; `200`, `success: false`, the compiler's
  error), a missing header, no files / a missing main file (`400`), bad extensions (`400`), a file of
  256 kB + 1 (`413`; 256 kB itself is accepted), 18 unsafe file names (`400`), seven patch and
  parameter names with `"`, `$()`, `;`, backticks, newlines, `*/`, quotes and non-ASCII (they
  compile; no command in them runs; the `.syx` and the web build are valid), the third of three
  concurrent compiles (`503` with `Retry-After`, answered at once; the running two finish), and a
  time-out. The time-out case runs a second service process in the same container with
  `COMPILE_TIMEOUT=80` (the service's floor; it never goes lower) and `COMPILER_MAKE` set to
  `test/slow-make.sh`, which never ends and leaves a child; the check waits the full 80 s (beside the
  rest of the matrix), then wants `200`, `success: false`, "timed out" and no process left. A real
  patch that takes over 80 s to compile does not exist; faking the time-out with a patch would be a
  tight check.
- **Matrix B** (`compile-matrix.sh B`, `ci/full.d/74-compile-matrix-b.sh`; about 2 minutes,
  outputs in `build/compile-matrix-B/out/`), 24 real library patches from the public GitHub
  repositories library patches link to (`fixtures/B/`, whose README gives the repositories,
  commits and licences, and every case): C++ (one to six files, `.c` files among them, the main file
  not first), Faust (one with a `.lib`), Pd and Heavy (one with three abstractions), Gen (an exported
  `.gendsp` with its `.h` and `.cpp`) and SOUL, with float parameters and buttons, and names with
  spaces, quotes and non-ASCII. Validated as matrix A; the web check presses buttons and sets
  parameters where a patch is silent without them. Five cannot build for reasons of their own (old
  SDK headers, C library `malloc` in `.c` files, C++17 in the web build, a Heavy message queue
  overflow): they are listed as excluded, and must
  still fail as recorded. No public Maximilian patch exists; A's fixture is the only one. The live API
  was down, so no uploaded sources are in B.

  Two things B found that are not the patches' fault. The service took a SOUL patch's class name
  from the main file's base name, as `patch-builder.php` did, so a file whose `[[ main ]]` graph
  has another name (`DiodeClipper.soul`, graph `Diode`) did not build; the service now reads the
  name from the source (`SOULCLASS`, docs/bugfixes.md) and `B-soul-diodeclipper` builds. And
  OwlProgram's web build (`WebSource/web.cpp`, `WEB_setButton`) calls the
  patch's `buttonChanged()` before it updates the button bits, so Heavy patches, which read the
  bits there, get presses and releases swapped in the preview (`webjs.js` `events`); setting
  `getProgramVector()->buttons` before the call would fix it. That one is left as a known issue.

## The gate check

`ci/quick.d/70-compile-cpp.sh` runs `compiler/test/compile-check.sh` once per platform (OWL2, then
OWL3: `OPL_PLATFORM`): the unit tests, the image build (cached), one container (named `$OPL_SESSION-compiler`, no network, removed on exit), the
Gain fixture compiled (`.syx` framing, header, length and CRC-32 as FirmwareSender writes them;
the `.min.js` loaded in a VM, its patch and parameter names, finite and non-silent output for a
sine input), and a syntax error (HTTP 200, `success: false`, the compiler's error). About 10 s
a platform with the images present; the first run pulls the OwlProgram images (about 5 GB each).

The full gate runs matrices A and C on OWL2 (`71`), B on OWL2 (`74`) and A and B on OWL3
(`ci/full.d/75-compile-matrix-owl3.sh`; `OPL_PLATFORM=OWL3`, outputs in `build/compile-matrix-OWL3/`).

## Not done yet

- The browser preview check (matrices A and B check the web build in a VM, without a browser) and
  the hardware sample for the operator.
- Time-out and concurrency tuning against real patches.
- OWL3 builds on demand (a queue, `202`), the background queue for missing OWL3 builds, and the
  upload picking the build for the connected device's platform. The API builds
  OWL3 when `PUT /builds/:id` asks for `platform: "OWL3"`.
- A read-only root file system (needs emscripten's cache moved to a writable volume).

## Compositions

`compilationType: "composition"` builds one patch from a composition descriptor and the sources of its boxes
(composition/docs/compiler.md), instead of a list of files:

```json
{ "name": "My chain", "compilationType": "composition", "descriptor": { "version": 1 },
  "boxes": { "clip": { "main": "ClipPatch.hpp", "files": [{ "name": "ClipPatch.hpp", "content": "<base64>" }] } },
  "targets": ["sysex", "web"], "platform": "OWL2" }
```

`boxes` has an entry for each box id of the descriptor's chain (at most 32; ids are identifiers). `targets` are `sysex`
(the platform's `.syx`) and `web` (`patch.js`, not minified), both by default. The answer is the shape of any compile; a
descriptor or box the composition compiler refuses is `success: false` with its reasons in `stderr`, and so is a
language that cannot be composed (the sources of Pd, Gen and SOUL boxes are accepted so that it can say why). When the build fails on compiler errors
in the sources of boxes, the answer also has `boxErrors: [ { box, errors: [ "<compiler error>" ] } ]`, the errors of each box
without directories (the device and web builds merged).

The image holds the composition compiler (`/srv/composition`, from `composition/`) and the OwlProgram build files the
published toolchain image lacks (`/srv/overlay`, from `compiler/overlay/`; `compiler/update-overlay.sh` refreshes
them from an OwlProgram checkout). Each composition builds in a private copy of `/owl` with the overlay laid over it
(`composition/bin/compose.js --local`), so the toolchain the other compilation types build in is unchanged. The
image's build context is the repository root (`compiler/Dockerfile.dockerignore` lists what is copied).
