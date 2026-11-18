#!/bin/sh
# Stands in for OwlProgram's make in the compiler's unit tests (unit.test.js): records its
# arguments, then acts on PATCHNAME: "Slow" sleeps for 3 s, "Broken" fails like a compile error,
# anything else writes the outputs the asked-for targets leave.
build=
name=
for a in "$@"; do
  case "$a" in
    BUILD=*) build=${a#BUILD=} ;;
    PATCHNAME=*) name=${a#PATCHNAME=} ;;
  esac
done
printf '%s\n' "$@" > "$build/args.txt"
case "$name" in
  Slow) sleep 3 ;;
  Broken) echo "GainPatch.hpp:3:1: error: expected class-name" >&2; exit 2 ;;
esac
for a in "$@"; do
  case "$a" in
    sysex) printf 'syx' > "$build/patch.syx" ;;
    minify) mkdir -p "$build/web" && printf 'var Module;' > "$build/web/patch.min.js" ;;
  esac
done
echo "Building patch $name"
