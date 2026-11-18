'use strict';
// Names that reach make, the shell inside OwlProgram's recipes, or C source.
//
// The compiler runs make with an argument array, so nothing here goes through a shell of ours.
// OwlProgram's recipes still paste make variables into shell commands (Makefile:
// `printf '.string "%.23s"\r\n' $(PATCHNAME)`, compile.mk: `"-DPATCHNAME=\"$(PATCHNAME)\""`), and
// make itself expands `$` in command-line variable values. So every value passed to make is
// either chosen by the service (paths, numbers) or reduced to characters that are inert in all
// of those places; the patch's real name only goes into metadata.h, as an escaped C string.

// A patch name as make sees it: letters, digits, `_`, `.`, `+`, `-`; anything else becomes `_`.
// Spaces too, because the Makefile's unquoted printf would split the name into several strings.
function makeName(name) {
  let s = String(name).replace(/[^A-Za-z0-9_.+-]/g, '_').slice(0, 63);
  if (!/[A-Za-z0-9]/.test(s)) s = 'Patch';
  return s;
}

// A name for hvcc's `-n`: it becomes part of C identifiers and file names in the export, so only
// letters, digits and `_`, and not starting with a digit.
function heavyName(name) {
  let s = String(name).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 63);
  if (!/^[A-Za-z_]/.test(s)) s = 'p' + s;
  return s;
}

// A C string literal (with the quotes) holding the UTF-8 bytes of `s`. Printable ASCII stays as
// it is except `"`, `\` and `?` (no trigraphs); every other byte becomes a three-digit octal
// escape, so no byte of the input can end the literal, start a comment or a new line.
function cString(s) {
  const bytes = Buffer.from(String(s), 'utf8');
  let out = '"';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x22 || b === 0x5c || b === 0x3f) out += '\\' + String.fromCharCode(b);
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += '\\' + ('00' + b.toString(8)).slice(-3);
  }
  return out + '"';
}

// A source file name: no path, no leading dot or dash, at most 100 characters of letters, digits,
// `_`, `.` and `-`. OwlProgram's makefiles glob PATCHSOURCE and pass the names to the shell, so
// nothing else is allowed in.
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

function isSafeFileName(name) {
  return typeof name === 'string' && FILE_NAME.test(name) && name.indexOf('..') === -1;
}

function extension(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

function baseName(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

// The class / module name OwlProgram derives from the main file: a C identifier.
function isIdentifier(s) {
  return /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(s);
}

module.exports = { makeName, heavyName, cString, isSafeFileName, extension, baseName, isIdentifier };
