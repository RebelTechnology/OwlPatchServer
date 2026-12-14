'use strict';
// Generates the host patch of a composition: one C++ patch that runs the boxes of a descriptor in
// series on the audio buffer it is given. The inputs are the descriptor and the sources of each box;
// nothing else is read. The host is built with OwlProgram's normal build (build.js).

const { validate } = require('./validate');

const HOST_FILE = 'Composition.hpp';
const HOST_CLASS = 'CompositionPatch';
// Names the generated code or OwlProgram's CompositePatch.h defines; a box may not use them.
const RESERVED_CLASSES = [HOST_CLASS, 'CompositePatch', 'CompositeControls', 'CompositeBinding'];
const SOURCE_EXTENSIONS = ['h', 'hh', 'hpp', 'c', 'cc', 'cpp'];
const MAIN_EXTENSIONS = ['h', 'hh', 'hpp'];
// OWL parameter ids a hardware control of the descriptor may be: A to H, then AA to DH.
const HARDWARE_PARAMETER = /^(?:[A-H]|[A-D][A-H])$/;
// Boxes that draw on the screen are patch subclasses in OwlProgram's libraries, which are built without
// the per-box controls a composition needs.
const SCREEN_PATCH = /\b(?:Monochrome|Colour)ScreenPatch\b/;

class CompositionError extends Error {
  constructor(errors) {
    super(errors.join('\n'));
    this.name = 'CompositionError';
    this.errors = errors;
  }
}

const text = (content) => (Buffer.isBuffer(content) ? content.toString('utf8') : String(content));
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
const extension = (name) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '');
const baseName = (name) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);
const isFileName = (n) => typeof n === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(n) && n.length <= 100;
const isClassName = (n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n);

// A C float literal: always has a '.' or an exponent, and the 'f' suffix.
function cFloat(x) {
  let s = String(Number(Math.fround(x).toPrecision(9)));
  if (!/[.e]/.test(s)) s += '.0';
  return s + 'f';
}

// A C string literal: printable ASCII as it is, every other byte as an octal escape.
function cString(s) {
  let out = '"';
  for (const byte of Buffer.from(String(s), 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (ch === '"' || ch === '\\') out += '\\' + ch;
    else if (byte >= 0x20 && byte < 0x7f && ch !== '?') out += ch; // '?' would start a trigraph
    else out += '\\' + byte.toString(8).padStart(3, '0');
  }
  return out + '"';
}

// The sources of the boxes, one flat directory like any patch's: a file two boxes share must be
// identical. Returns the files and the main file and class of each box.
function collectSources(chain, boxes, errors) {
  const files = new Map(); // name -> { content, box }
  const mains = new Map(); // box id -> { main, className }
  for (const id of Object.keys(boxes)) {
    if (!chain.some((b) => b && b.id === id)) errors.push(`sources given for "${id}", which is not a box of the chain`);
  }
  chain.forEach((box, i) => {
    if (!box || typeof box.id !== 'string') return;
    const where = `chain[${i}] (box "${box.id}")`;
    const src = boxes[box.id];
    if (!src || !Array.isArray(src.files) || src.files.length === 0) {
      errors.push(`${where}: no sources given`);
      return;
    }
    let ok = true;
    for (const f of src.files) {
      if (!isFileName(f.name) || !SOURCE_EXTENSIONS.includes(extension(f.name))) {
        errors.push(`${where}: "${f.name}" is not a C++ source file name (letters, digits, _ . -; one of .${SOURCE_EXTENSIONS.join(' .')})`);
        ok = false;
      } else if (f.name === HOST_FILE) {
        errors.push(`${where}: "${f.name}" is the name of the generated host file`);
        ok = false;
      }
    }
    const main = src.main;
    if (!src.files.some((f) => f.name === main)) {
      errors.push(`${where}: main file "${main}" is not among its sources`);
      return;
    }
    if (!MAIN_EXTENSIONS.includes(extension(main)) || !isClassName(baseName(main))) {
      errors.push(`${where}: main file "${main}" must be <ClassName>.${MAIN_EXTENSIONS.join('|')}, named after the patch class it declares`);
      return;
    }
    const className = baseName(main);
    if (RESERVED_CLASSES.includes(className)) {
      errors.push(`${where}: patch class "${className}" is a name the composition uses; rename the class and its file`);
      ok = false;
    }
    const mainText = stripComments(text(src.files.find((f) => f.name === main).content));
    if (!new RegExp(`\\b(?:class|struct)\\s+${className}\\b\\s*(?:final\\s*)?[:{]`).test(mainText)) {
      errors.push(`${where}: main file "${main}" does not declare class ${className}`);
      ok = false;
    }
    for (const f of src.files) {
      if (SCREEN_PATCH.test(stripComments(text(f.content)))) {
        errors.push(`${where}: "${f.name}" uses a screen patch class, which a composition does not support`);
        ok = false;
      }
    }
    if (!ok) return;
    for (const f of src.files) {
      const prior = files.get(f.name);
      const content = Buffer.from(f.content);
      if (prior && !prior.content.equals(content)) {
        errors.push(`${where}: "${f.name}" differs from the file of that name in box "${prior.box}"; boxes share one source directory, so same-named files must be identical`);
      } else if (!prior) {
        files.set(f.name, { content, box: box.id });
      }
    }
    mains.set(box.id, { main, className });
  });
  return { files, mains };
}

// Which hardware parameter each box parameter is bound to, from the assignments. A parameter has one source.
function parameterSources(descriptor, errors) {
  const sources = new Map(); // "box\0parameter" -> { control, scale, offset }
  const controls = new Map((descriptor.frame.controls || []).map((c) => [c.id, c]));
  const used = new Map(); // control id -> name shown on the hardware
  (descriptor.assignments || []).forEach((a, i) => {
    if (!HARDWARE_PARAMETER.test(a.control)) {
      errors.push(`assignments[${i}].control: "${a.control}" is not an OWL parameter (A to H, AA to DH)`);
      return;
    }
    used.set(a.control, (controls.get(a.control) || {}).name || a.control);
    a.targets.forEach((t, j) => {
      const key = `${t.box}\0${t.parameter}`;
      if (sources.has(key)) {
        errors.push(`assignments[${i}].targets[${j}]: parameter "${t.parameter}" of box "${t.box}" is already driven by control "${sources.get(key).control}"`);
      } else {
        sources.set(key, { control: a.control, scale: t.scale, offset: t.offset });
      }
    });
  });
  return { sources, used };
}

function checkBoxes(chain, errors) {
  chain.forEach((box, i) => {
    if (box.language !== 'cpp') {
      errors.push(`chain[${i}] (box "${box.id}"): language "${box.language}" is not supported, only "cpp" boxes can be composed`);
    }
    if (box.inPlace !== true) {
      errors.push(`chain[${i}] (box "${box.id}"): not safe in place; every box processes the one shared buffer, so inPlace must be true`);
    }
  });
}

function bindingsFor(box, sources) {
  return box.parameters.map((p) => {
    const range = p.max - p.min;
    const s = sources.get(`${box.id}\0${p.name}`);
    if (s) {
      // the box sees (control * scale + offset - min) / (max - min), limited to 0..1 by the host
      return { name: p.name, source: `(int8_t)PARAMETER_${s.control}`, scale: s.scale / range, offset: (s.offset - p.min) / range };
    }
    return { name: p.name, source: 'MappedPatchControls::NONE', scale: 0, offset: (p.default - p.min) / range };
  });
}

function hostSource(chain, mains, sources, used) {
  const includes = [...new Set(chain.map((b) => mains.get(b.id).main))];
  let out = '// Generated by the composition compiler. Do not edit.\n';
  out += `#ifndef __Composition_hpp__\n#define __Composition_hpp__\n\n#include "CompositePatch.h"\n`;
  for (const f of includes) out += `#include "${f}"\n`;
  out += '\n';
  chain.forEach((box, i) => {
    const b = bindingsFor(box, sources);
    if (b.length === 0) return;
    out += `static const CompositeBinding compositionBox${i}Bindings[] = {\n`;
    for (const x of b) out += `  {${cString(x.name)}, ${x.source}, ${cFloat(x.scale)}, ${cFloat(x.offset)}},\n`;
    out += '};\n';
  });
  out += `\nclass ${HOST_CLASS} : public CompositePatch {\npublic:\n  ${HOST_CLASS}() : CompositePatch(${chain.length}) {\n`;
  for (const [id, name] of used) out += `    registerParameter(PARAMETER_${id}, ${cString(name)});\n`;
  chain.forEach((box, i) => {
    const n = box.parameters.length;
    out += `    addBox<${mains.get(box.id).className}>(${cString(box.id)}, ${n ? `compositionBox${i}Bindings` : 'NULL'}, ${n});\n`;
  });
  out += `  }\n};\n\n#endif // __Composition_hpp__\n`;
  return out;
}

// Generates the host and the flat source directory to build it from.
//   descriptor: the parsed descriptor
//   boxes: { <box id>: { main: 'ClassName.hpp', files: [{ name, content }] } }
// Returns { hostFile, hostClass, files: [{ name, content }], host }. Throws CompositionError with every
// problem found when the descriptor or a box cannot be built.
function generate({ descriptor, boxes }) {
  const errors = validate(descriptor);
  if (errors.length) throw new CompositionError(errors.map((e) => `descriptor: ${e}`));
  const chain = descriptor.chain;
  checkBoxes(chain, errors);
  const { files, mains } = collectSources(chain, boxes || {}, errors);
  const { sources, used } = parameterSources(descriptor, errors);
  if (errors.length) throw new CompositionError(errors);
  const host = hostSource(chain, mains, sources, used);
  const out = [...files].map(([name, f]) => ({ name, content: f.content }));
  out.push({ name: HOST_FILE, content: Buffer.from(host) });
  return {
    hostFile: HOST_FILE,
    hostClass: HOST_CLASS,
    files: out,
    host,
    inputs: descriptor.frame.inputs,
    outputs: descriptor.frame.outputs,
  };
}

module.exports = { generate, CompositionError, HOST_FILE, HOST_CLASS, cString, cFloat };
