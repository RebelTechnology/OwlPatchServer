# Matrix B fixtures: real library patches

Matrix B of the compile matrix (`compiler/test/compile-matrix.sh B`,
`ci/full.d/74-compile-matrix-b.sh`) compiles these patches through the compiler service and
validates the outputs as matrix A does. `patches.json` is the table (`../../matrix-b.js` says what
each field means); one directory per patch holds exactly the files sent, in their original form.

## Where they come from

The live API was down (503) when these were taken, so the sources are the public GitHub
repositories that library patches link to, not uploads from the live site. Each repository was
fetched once, on 2026-11-18, with one unauthenticated GET of its archive
(`https://codeload.github.com/<owner>/<repo>/tar.gz/<ref>`; the commit is the archive's
`pax_global_header` comment), one request at a time. The SOUL examples were fetched as single
files from `https://raw.githubusercontent.com/soul-lang/SOUL/master/examples/patches/...`, and
`master`'s commit read from `https://github.com/soul-lang/SOUL.git/info/refs?service=git-upload-pack`
at the same time. Nothing was changed in any file.

| Source (`patches.json`) | Repository | Commit | Licence |
|---|---|---|---|
| `OwlPatches` | https://github.com/pingdynasty/OwlPatches (`master`) | `dc005be402d53c74f43355963a8e97fbf2536383` | GPL-2.0 |
| `MyPatches` | https://github.com/pingdynasty/MyPatches (default branch) | `064fd884e0571a9cca44dc7beb7ef206490ecd2b` | none stated (Martin Klang's own) |
| `OwlGenPatches` | https://github.com/pingdynasty/OwlGenPatches (default branch) | `abd57d517513c649f941b35a9eddc3a007133b47` | none stated (Martin Klang's own) |
| `owl_modular_patches` | https://github.com/kaosbeat/owl_modular_patches (default branch) | `b10673b02d8b04f9c7a0c1391e8bda6188e57e12` | GPL-3.0 |
| `SOUL` | https://github.com/soul-lang/SOUL (`master`) | `2f8f74e8efae005e6f1e6d5f4f11b5ae22104143` | ISC (the examples) |

Also found and not used, because they state no licence and are not the operator's:
`reactify/OwlPatches` (Pd, including the largest Pd patch seen, `dev/wavetable/wavetable.pd`,
131 kB) and `xamanza/LICH.Pd.Patches` (Pd for the Lich, `STOKE.Patterns.pd`, 81 kB).

## The patches

The names are the kind the library shows, chosen for the matrix (the live API was not there to
read them from): with spaces, an apostrophe, double quotes, and non-ASCII (`«»`, accents, CJK). The
main file is in bold; files are sent in the order listed.

| Case | Type | Name | Files | Source: path | kB |
|---|---|---|---|---|---|
| `B-cpp-freeverb` | cpp | FreeVerb | ReverbHeader.h, **FreeVerbPatch.hpp** | OwlPatches: FreeVerbPatch.hpp, ReverbHeader.h | 9.4 |
| `B-cpp-jotreverb` | cpp | Jot Reverb | JotReverbPatch.hpp | OwlPatches: JotReverbPatch.hpp | 25.5 |
| `B-cpp-autotalent` | cpp | Autotalent | fftsetup.c, fftsetup.h, mayer_fft.c, mayer_fft.h, **AutotalentPatch.hpp** | OwlPatches: Autotalent/ (the five files) | 53.4 |
| `B-cpp-siren` | cpp | Siren (contest entry) | SirenPatch.hpp | OwlPatches: Contest/SirenPatch.hpp | 13.4 |
| `B-cpp-mdabandisto` | cpp | mda Bandisto | MdaBandistoPatch.hpp | OwlPatches: mdaPorts/MdaBandistoPatch.hpp | 5.6 |
| `B-cpp-gverb` | cpp | Juhana's GVerb | gverb.c, gverb.h, gverbdsp.c, gverbdsp.h, ladspa-util.h, **GVerbPatch.hpp** | MyPatches: gverb/ (the six files) | 23.2 |
| `B-cpp-bassdrum` | cpp | Bass Drum | Drum.hpp, Oscillators.hpp, BassDrum.hpp, **BassDrumPatch.hpp** | MyPatches: the four files | 6.7 |
| `B-cpp-stereochorus` | cpp | Stereo Chorus | **StereoChorusPatch.hpp**, MorphingLFO.h, TapTempoOscillator.h | MyPatches: the three files | 20.3 |
| `B-cpp-shortconvolution` | cpp | Short Convolution | impulse-response.h, **ShortConvolutionPatch.hpp** | MyPatches: the two files | 161.1 |
| `B-cpp-drumsynth` | cpp | Drum Synth | DrumSynthVoice.h, **DrumSynthPatch.hpp** | MyPatches: the two files | 38.6 |
| `B-cpp-supersawpad` | cpp | Super Saw Pad | SuperSaw.hpp, **SuperSawPadPatch.hpp** | MyPatches: the two files | 13.5 |
| `B-faust-echo` | faust | Faust Echo | Echo.dsp | OwlPatches: Faust/Echo.dsp | 0.3 |
| `B-faust-guitarixmoog` | faust | Guitarix Moog | guitarix.lib, **GuitarixMoog.dsp** | OwlPatches: Guitarix/GuitarixMoog.dsp, Guitarix/guitarix.lib | 8.7 |
| `B-faust-zitareverb` | faust | Zita Rev1 «Réverbération» 日本 | ZitaReverb.dsp | MyPatches: ZitaReverb.dsp | 6.0 |
| `B-faust-basicstring` | faust | Basic "String" | BasicString.dsp | MyPatches: BasicString.dsp | 0.8 |
| `B-pd-flanger` | pd | kaos flanger | flanger.pd | owl_modular_patches: flanger.pd | 5.3 |
| `B-heavy-hypersaw` | heavy | owl_hypersaw | owl_hypersaw.pd | owl_modular_patches: owl_hypersaw.pd | 3.4 |
| `B-pd-kaosseq` | pd | kaos.seq (no array) | kaos.adsr.pd, kaos.count.pd, hv.vline.pd, **kaos.seq_noarray.pd** | owl_modular_patches: the four files | 7.2 |
| `B-heavy-kick` | heavy | Kick | Kick.pd | owl_modular_patches: Kick.pd | 4.2 |
| `B-pd-template` | pd | Pd template | template.pd | MyPatches: template.pd | 1.3 |
| `B-gen-combfilter` | gen | Comb Filter | **CombFilter.gendsp**, CombFilter.h, CombFilter.cpp | OwlGenPatches: CombFilter/code/CombFilter.gendsp, CombFilter/other/CombFilter.{h,cpp} | 21.4 |
| `B-soul-delay` | soul | SOUL Delay | Delay.soul | SOUL: examples/patches/Delay/Delay.soul | 1.2 |
| `B-soul-diodeclipper` | soul | Diode Clipper | DiodeClipper.soul | SOUL: examples/patches/DiodeClipper/DiodeClipper.soul | 3.4 |
| `B-soul-reverb` | soul | SOUL Reverb | Reverb.soul | SOUL: examples/patches/Reverb/Reverb.soul | 9.2 |

Requests carry the patches' float parameters and buttons as the API stores them (buttons as
`type: "bool"` from id 80), and the web check presses the patch's buttons and sets its parameters
where the patch is silent without them (`web` in the table).

## Excluded: cannot build for a reason of the patch's own

These are still compiled on every run and must still fail with the error the table records, so a
change that makes one build shows up as a failure to update the table.

| Case | Why |
|---|---|
| `B-cpp-jotreverb` | The device build compiles; the web build (emscripten's clang, C++17) refuses the patch's `register` variables. Old code, needs `-std=c++14` or the `register`s removed. |
| `B-cpp-supersawpad` | The device build compiles; the web build (clang) finds no `max` for the patch's mixed `float`/`double` arguments (gcc's headers accept it). |
| `B-cpp-autotalent` | Link error, `undefined reference to _sbrk`: its `.c` files call the C library's `malloc`/`calloc`, which an OWL2 patch does not have (the SDK maps them to `pvPortMalloc` only through `basicmaths.h`, which the `.c` files do not include). Written for the OWL1 SDK. |
| `B-cpp-shortconvolution` | Needs `ShortPatch.h`, which the current SDK no longer has. It is the largest patch found (161 kB, `impulse-response.h`); the largest that builds is `B-cpp-drumsynth` (38.6 kB, `DrumSynthVoice.h`). Matrix C checks the 256 kB limit itself. |
| `B-pd-kaosseq` | Compiles, with a valid `.syx`, but the web build aborts on its first block: `hv.vline`'s `[pipe 0]` queues more delayed messages than Heavy's limit of 8 (`HvControlDelay.c` assertion). |

## Failing on the pinned image: `imageBug`

A patch that builds with a working toolchain but not with the pinned OwlProgram image carries
`imageBug` (`{ error, reason }`, like `exclude`): it is compiled on every run and must fail with that
error, so pinning a fixed image shows up as a failure to drop the entry. The matrix prints these as
`IMAGE BUG`.

| Cases | Why |
|---|---|
| `B-pd-flanger`, `B-heavy-hypersaw`, `B-pd-kaosseq`, `B-heavy-kick` | OwlProgram v24.1 (both `v24.1-owl2` and `v24.1-owl3`) runs hvcc 0.17.3, whose OWL generator (c2owl) gives a classic `[r Channel-A]` parameter no default and then computes `(defvalue-minvalue)/(maxvalue-minvalue)` in its templates: hvcc stops with `c2owl: unsupported operand type(s) for -: 'NoneType' and 'int'`. The image pinned before v24.1 used OwlProgram's own templates, which skipped the default when there was none. OwlProgram commit `a402cef` (branch `patch-library`, `Tools/fix-hvcc-owl-defaults.py`) restores that guard; on an image derived from `v24.1-owl2` with it, all four build and pass as before (`B-pd-kaosseq` then fails in the web build as recorded above). Every Pd patch that names its parameters `Channel-X` without `@owl` attributes is hit, which is most Pd patches in the library. |

No real Maximilian patch was found in any public repository (Maximilian's own examples use
`play(double*)`, OwlProgram's wrapper `play(float*)`); matrix A's `Maximilian` fixture is the only
one. Tried and left out: `MyPatches/Clarinet.dsp` builds, but stays silent in the Node check for
every button and parameter setting tried.

## What matrix B found

- Names with spaces, quotes and non-ASCII compile. The web build's patch name and the device's
  program name are the make name (`Juhana's GVerb` is `Juhana_s_GVerb`, `Basic "String"` is
  `Basic__String_`), and the device's is cut to 23 characters
  (`Zita Rev1 «Réverbération» 日本` is `Zita_Rev1__R_verb_ratio` on the device and
  `Zita_Rev1__R_verb_ration____` in the web build). See `compiler/README.md`, "Patch names".
- A web build's buttons reach a Heavy patch one step late: OwlProgram's `WebSource/web.cpp`
  calls the patch's `buttonChanged()` before it updates the button bits the patch reads, so a Heavy
  patch (which reads `isButtonPressed()` inside `buttonChanged()`) sees a press as a release and a
  release as a press. The `B-heavy-kick` check presses twice around a block (`events` in
  `webjs.js`). C++ and Faust patches that poll the buttons are not affected. Backlog item for
  OwlProgram.
- hvcc drops unconnected receivers inconsistently: `template.pd`'s web build registers all five
  `Channel_A`...`Channel_E` parameters on some runs and only the connected ones on others (the
  `.syx` size changes with it). The table does not pin that patch's parameter names.
