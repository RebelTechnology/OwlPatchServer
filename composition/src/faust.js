'use strict';
// Faust boxes. OwlProgram's Faust build (faust.mk) turns one .dsp into FaustPatch.hpp: the Faust-generated
// class `mydsp` inside OwlProgram's architecture file (FaustSource/owl.cpp), which adds the common
// infrastructure, the OWL glue class `FaustPatch` and the extern "C" functions the Faust code may call.
// All of that has fixed names, so a second Faust patch in the same source file redefines them.
//
// A box is isolated by giving the generated code names of its own and by letting what must exist once
// exist once (docs/languages.md):
//   - Faust's -cn names the dsp class and everything Faust derives from it (tables, helper functions,
//     the include guard) <Base>FaustDsp;
//   - the glue class and its include guard, which both contain `FaustPatch`, become <Base>FaustPatch;
//   - the extern "C" functions are defined by the first box's header only;
//   - the common infrastructure is already guarded by the architecture file and is shared by all boxes.
// The architecture's MIDI voice allocator and V/Oct converters are single global objects: at most one
// box may use them.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { docker } = require('./build');

const ARCH_FILES = ['owl.cpp', 'owl.lib', 'faustmath.h', 'owl.h', 'WaveReader.h'];
// The architecture's own header the generated code includes, which the build has to find in the sources.
const SUPPORT_FILES = ['faustmath.h'];

const SCRIPT = `
JOB=\${JOB:-/job}
OWL=\${OWL:-/owl}
cd "$JOB" || exit 2
for dir in */; do
  id=\${dir%/}
  { read -r main; read -r dspclass; } < "$id/.args"
  faust -light -I "$JOB/$id" -i -inpl -mem -cn "$dspclass" -a "$OWL/FaustSource/owl.cpp" -fm faustmath.h \\
    "$JOB/$id/$main" "$OWL/FaustSource/owl.lib" -o "$JOB/$id/out.hpp" > "$JOB/$id/faust.log" 2>&1
  echo "$?" > "$JOB/$id/status"
done
cp "$OWL/FaustSource/faustmath.h" "$JOB/faustmath.h"
chown -R "$HOST_UID:$HOST_GID" "$JOB"
exit 0
`;

const names = (base) => ({ dsp: `${base}FaustDsp`, patch: `${base}FaustPatch`, file: `${base}FaustPatch.hpp` });

const unescape = (s) => s.replace(/\\(.)/g, '$1');

// What a box's generated code says about itself, read from the Faust-generated dsp class.
function inspect(text, dspClass) {
  const start = text.indexOf(`class ${dspClass} : public dsp`);
  if (start < 0) return null;
  const dsp = text.slice(start);
  const count = (re) => {
    const m = re.exec(dsp);
    return m ? Number(m[1]) : null;
  };
  const inputs = count(/int getNumInputs\(\)\s*\{\s*return\s+(\d+)\s*;/);
  const outputs = count(/int getNumOutputs\(\)\s*\{\s*return\s+(\d+)\s*;/);
  if (inputs === null || outputs === null) return null;
  // owl.cpp registers a widget as an OWL parameter, under its label, when it has an OWL declaration that
  // names a parameter (not a button).
  const declared = new Map();
  const widgets = new Set();
  const re = /ui_interface->declare\(&(\w+),\s*"OWL",\s*"([^"]*)"\)|ui_interface->add(?:Horizontal|Vertical)Slider\("((?:[^"\\]|\\.)*)",\s*&(\w+)|ui_interface->addNumEntry\("((?:[^"\\]|\\.)*)",\s*&(\w+)/g;
  let m;
  while ((m = re.exec(dsp)) !== null) {
    if (m[1]) {
      declared.set(m[1], m[2]);
    } else {
      const zone = m[4] || m[6];
      const id = declared.get(zone);
      if (id !== undefined && !/^(?:PUSH|Button[A-D])$/i.test(id)) widgets.add(unescape(m[3] || m[5]));
    }
  }
  return {
    inputs,
    outputs,
    parameters: widgets,
    midi: /m->declare\("options",\s*"[^"]*\[\s*midi\s*:\s*on\s*\]/i.test(dsp),
    soundfile: /ui_interface->addSoundfile\(/.test(dsp),
    voct: /m->declare\("owl",\s*"[^"]*voct\s*:/i.test(dsp),
  };
}

// Gives the translated box its own names. `raw` is the output of faust on the box's .dsp with the OWL
// architecture and -cn <Base>FaustDsp. Returns { text, info } or { error }.
function adapt(raw, base) {
  const n = names(base);
  const info = inspect(raw, n.dsp);
  if (!info) return { error: `the Faust output for ${base}.dsp is not what OwlProgram's architecture file makes (no class ${n.dsp} : public dsp with its channel counts)` };
  let text = raw.split('FaustPatch').join(n.patch);
  const open = text.indexOf('\nextern "C" {');
  const end = text.lastIndexOf(`\n#endif // __${n.patch}_h__`);
  if (!text.includes(`class ${n.patch} : public Patch`) || open < 0 || end < open) {
    return { error: `the Faust output for ${base}.dsp is not what OwlProgram's architecture file makes (no class ${n.patch} and extern "C" block)` };
  }
  // the extern "C" block is the architecture's glue for the Faust code: one definition for all boxes
  text = `${text.slice(0, open)}\n#ifndef __FaustOwlFunctions__\n#define __FaustOwlFunctions__${text.slice(open, end)}\n#endif // __FaustOwlFunctions__${text.slice(end)}`;
  return { text, info };
}

// Runs faust in a container of the toolchain image on each box: boxes is [{ id, base, main, files }], the
// files being the box's .dsp and .lib files. Returns { outputs: { <id>: text }, errors: [..], support: [{ name,
// content }] }. The container has no network and is removed afterwards.
function translate({ boxes, image, owlprogram, timeoutS, local }) {
  const job = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'composition-faust-'));
  const container = `composition-faust-${process.pid}-${Date.now().toString(36)}`;
  const result = { outputs: {}, errors: [], support: [] };
  try {
    for (const b of boxes) {
      fs.mkdirSync(path.join(job, b.id));
      for (const f of b.files) fs.writeFileSync(path.join(job, b.id, f.name), f.content);
      fs.writeFileSync(path.join(job, b.id, '.args'), `${b.main}\n${names(b.base).dsp}\n`);
    }
    if (local) {
      const run = spawnSync('sh', ['-c', SCRIPT], {
        encoding: 'utf8', timeout: (timeoutS || 300) * 1000, killSignal: 'SIGKILL',
        env: Object.assign({}, local.env || process.env, { JOB: job, OWL: local.owlDir, HOST_UID: process.getuid(), HOST_GID: process.getgid() }),
      });
      if (run.error || run.status !== 0) {
        return Object.assign(result, { errors: [`faust did not run: ${run.error ? run.error.message : (run.stderr || '').trim()}`] });
      }
      return collect(job);
    }
    const create = docker(['create', '--name', container, '--network', 'none', '--memory', '2g', '--pids-limit', '256',
      '-e', `HOST_UID=${process.getuid()}`, '-e', `HOST_GID=${process.getgid()}`, image, 'sh', '-c', SCRIPT]);
    if (create.status !== 0) return Object.assign(result, { errors: [`docker create failed: ${create.stderr.trim()}`] });
    const copy = docker(['cp', `${job}/.`, `${container}:/job`]);
    if (copy.status !== 0) return Object.assign(result, { errors: [`docker cp failed: ${copy.stderr.trim()}`] });
    if (owlprogram) {
      for (const f of ARCH_FILES) {
        const file = path.join(owlprogram, 'FaustSource', f);
        if (fs.existsSync(file)) docker(['cp', file, `${container}:/owl/FaustSource/${f}`]);
      }
    }
    const run = docker(['start', '-a', container], { timeout: (timeoutS || 300) * 1000 });
    if (run.status !== 0) return Object.assign(result, { errors: [`the Faust container failed (${run.status}): ${(run.stderr || '').trim()}`] });
    const out = path.join(job, 'out');
    fs.mkdirSync(out);
    const back = docker(['cp', `${container}:/job/.`, out]);
    if (back.status !== 0) return Object.assign(result, { errors: [`docker cp of the result failed: ${back.stderr.trim()}`] });
    return collect(out);
  } finally {
    if (!local) docker(['rm', '-f', container]);
    fs.rmSync(job, { recursive: true, force: true });
  }

  function collect(out) {
    const read = (...p) => (fs.existsSync(path.join(out, ...p)) ? fs.readFileSync(path.join(out, ...p), 'utf8') : '');
    for (const b of boxes) {
      if (read(b.id, 'status').trim() === '0' && read(b.id, 'out.hpp')) {
        result.outputs[b.id] = read(b.id, 'out.hpp');
      } else {
        const log = read(b.id, 'faust.log').trim().split('\n').slice(0, 20).join('\n');
        result.errors.push(`box "${b.id}": faust could not compile ${b.main}:\n${log}`);
      }
    }
    for (const name of SUPPORT_FILES) {
      if (fs.existsSync(path.join(out, name))) result.support.push({ name, content: fs.readFileSync(path.join(out, name)) });
    }
    return result;
  }
}

module.exports = { names, adapt, inspect, translate, SUPPORT_FILES, ARCH_FILES };
