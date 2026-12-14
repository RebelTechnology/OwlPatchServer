# Languages in a composition

A composition builds all its boxes into one OWL patch: one source directory, one translation unit, one
program. A box can therefore be written in a language only if the code its front-end generates can sit beside
the code of other boxes, including another box of the same language. This document records how each front-end
of the OWL toolchain names what it generates, which of them a composition can contain, and how the compiler
isolates the ones it supports. The compiler's own behaviour is in [compiler.md](compiler.md).

The facts below come from OwlProgram's build (`Makefile`, `compile.mk`, `faust.mk`, `heavy.mk`, `gen.mk`,
`soul.mk`), its front-end sources (`FaustSource/owl.cpp`, `GenSource/GenPatch.hpp`, `SoulSource/SoulPatch.hpp`),
hvcc's `c2owl` templates in the toolchain image, and faust 2.88 in the toolchain image.

| Language | In a composition | Why |
|---|---|---|
| C++ | yes | The box's classes are its own; the compiler checks the names it needs. |
| Faust | yes | Faust renames its dsp class (`-cn`); the architecture file's wrapper is renamed and its shared parts guarded by the compiler. |
| Pd through Heavy (`pd`) | no | The OWL wrapper and its constants header have fixed names and macros. |
| Gen | no | One shared library and a wrapper bound to one namespace alias. |
| SOUL | no | A header of fixed name, included after macros that change the whole source. |
| pdlang | no | It has no OWL build. |

## How each front-end names what it generates

### C++

A patch is a class derived from `Patch`; the build includes the main file (`PATCHFILE`) and registers the class
(`PATCHCLASS`). A box keeps whatever names it declares, so two C++ boxes clash only when they declare the same
class, function or global with different definitions in the one translation unit, and the compiler refuses
the cases it can see: a file name two boxes share with different content, and the names the composition itself
uses (`CompositionPatch`, `CompositePatch`, `CompositeControls`, `CompositeBinding`).

### Faust

`faust.mk` runs `faust` on `<name>.dsp` with `FaustSource/owl.cpp` as the architecture file and writes one
`FaustPatch.hpp`. The names in it:

- the dsp class, `mydsp` unless `-cn <name>` is given. Faust derives other names from it: the include guard
  `__<name>_H__`, the helper functions and tables (`<name>_faustpower2_f`, `ftbl0<name>SIG0`), the static
  memory manager `<name>::fManager`;
- the architecture's glue class `FaustPatch` and its include guard `__FaustPatch_h__`, which wraps the whole file;
- the architecture's common infrastructure, in one block guarded by `__FaustCommonInfrastructure__` (the
  classes `MonoVoiceAllocator`, `MetaData`, `OwlParameter`, `OwlUI`, `OwlMemoryManager`, the Faust library
  headers, which `-i` writes into the file with their own guards): defined once, however many files carry it;
- globals in that block: the MIDI state `fKey`, `fFreq`, `fGain`, `fGate`, `fBend` (static), the voice allocator
  `allocator`, and the V/Oct converters `fVOctInput` and `fVOctOutput`;
- an `extern "C"` block after the glue class, with the functions the Faust code may call (`owl_pushbutton`,
  `owl_button`, `owl_parameter`, `sample2hertz` and others), which is not guarded: two files that carry it
  define each function twice.

Parameters: only a widget with an OWL declaration (`hslider("gain[OWL:A]", ...)`) becomes an OWL parameter, which
the glue registers under the widget's label.

### Pd through Heavy (`pd`, `heavy`)

`heavy.mk` runs `hvcc -g owl -n owl` on `<name>.pd`, and the build includes `HeavyOwl_owl.hpp`. The names:

- the Heavy context class `Heavy_<name>` (`-n`) and its files, which hvcc lets the caller choose;
- the library it writes with every export under the same names (`HvHeavy.h`, `HvHeavy.cpp`, `Hv*` files);
- the OWL wrapper `HeavyOwl_owl.hpp`, whose class is always `HeavyPatch`, which also defines the `BUTTON_*` macros
  and the `HV_HASH_*` hash macros, and a static `owlSendHook`;
- `HeavyOwlConstants.h`, which `#define`s `HV_NAME_CHANNEL_<id>`, `HV_HASH_*_CHANNEL_<id>`, `HV_MIN_CHANNEL_<id>`,
  `HV_MAX_CHANNEL_<id>` and `HV_DEFAULT_CHANNEL_<id>` for every parameter, under the same macro names for every
  patch;
- `compile.mk` adds `-DHV_SIMD_NONE=1 -DHV_BARE_METAL` to the whole build when `HEAVY` is set.

`-n` separates the context classes, but the wrapper class, the constants header and its macros are the same for
every export. The Heavy support would need the wrapper template changed in hvcc (or each box's wrapper rewritten),
which is outside this project.

### Gen

`gen.mk` copies `GenSource/*` (`genlib.cpp` and headers, `GenPatch.hpp`) and writes `gen.h`: an include of the
export's header and `namespace gen = <export name>;`. The names:

- the export's namespace (gen~'s default is `gen_exported`), holding `create`, `perform`, `setparameter`,
  `getparametername`, ... and the generated state;
- `GenPatch.hpp`: `class GenPatch`, its helper classes (`MonoVoiceAllocator`, `GenParameter`, `GenButton`, ...), which
  reach the export only through the one alias `gen`; the optional `GenParameterMap.h` and `metadata.h` headers by
  fixed name;
- `genlib`: one runtime with global state (`CommonState`, the allocation functions), compiled into the patch.

One alias `gen` means one export per translation unit, and `MonoVoiceAllocator` is also the Faust architecture's
class name, so Gen and Faust boxes clash too.

### SOUL

`soul.mk` runs `soul generate --cpp` into `<name>.hpp` and writes `soul.hpp`, which includes it and defines
`SOULPATCH` as the export's processor class. The names and macros:

- `SoulPatch.hpp`: `class SoulPatch`, the namespace `owl` with replacements of the math functions;
- the macros it sets before `soul.hpp`: `#undef` of `min`, `max`, `sin`, `cos`, `exp`, `sqrt`, `pow`, `log`,
  `log10`, `#define SOUL_INTRINSICS owl`, and `#define double float`, which stays defined for everything that
  follows in the translation unit;
- `soul.hpp`, whose name is the same for every box.

### pdlang

pdlang compiles a Pd patch to WebAssembly in the browser (the Pd editor's Run), with no C++ source, no OWL wrapper
and no OWL build (`PUT /builds/:id` answers 501 for a `pdlang` patch). There is nothing to name and nothing to
compose.

## What a composition does about it

The compiler gives each box that it supports names of its own and refuses the rest with the reasons above
(`language "pd" is not supported in a composition: ...`). The refusal is the validator's own `language` list
checked against the supported ones, so a descriptor that names `pd`, `pdlang`, `gen` or `soul` is valid and
cannot be built.

### Faust boxes

A Faust box is a `<Name>.dsp` (`--box id=<Name>.dsp`; the `.dsp` and `.lib` files in its directory are the box's).
The compiler runs `faust` on it in the toolchain container, as `faust.mk` does, with these differences in the
command and in the result:

1. `-cn <Name>FaustDsp` names the dsp class, and with it the guard, helpers and tables Faust derives from it.
2. In the result, `FaustPatch` becomes `<Name>FaustPatch` everywhere (the glue class and the include guard), and
   the file is `<Name>FaustPatch.hpp`.
3. The `extern "C"` block is wrapped in `#ifndef __FaustOwlFunctions__`, so the first header that is included
   defines the functions and the others do not.
4. `faustmath.h`, which the generated code includes, is written beside the boxes' sources (the build normally copies
   it into the build directory).

The common infrastructure stays shared: its guard is the architecture's own, and every box's classes use it
(`OwlUI`, `OwlParameter`, ...). Two boxes of one `.dsp` file share the one header and class, and are two
instances.

The compiler checks, and refuses with the box and the reason:

- the dsp's channel counts equal the descriptor's `inputs` and `outputs` (the glue gives the dsp the buffer's
  channels one to one, in place);
- every descriptor parameter is the label of a widget with an OWL declaration, since only those register a
  parameter; an undeclared widget, a button (`[OWL:PUSH]`) or a missing label is named;
- at most one box uses MIDI (`declare options "[midi:on]";`) and at most one uses V/Oct (`declare owl "[voct:...]";`),
  because the architecture's note allocator and converters are single global objects that every box of a composition
  would update;
- sound files are not available (the build does not define `SOUNDFILE`), so a dsp with a `soundfile` widget is refused.

Faust boxes are in place: the dsp is compiled with `-inpl`, and the glue passes the one buffer as both inputs and
outputs.

### What stays shared

The state in the Faust infrastructure that is not per box: `fKey`, `fFreq`, `fGain`, `fGate`, `fBend` (written by
the one MIDI box, read by that box only) and the architecture's `allocator`. Hence the single MIDI and V/Oct box.
Everything a box owns (the dsp object, its widgets and parameters, its memory manager) is per instance.
