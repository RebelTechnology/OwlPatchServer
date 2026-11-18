'use strict';
// Validates a POST /compile body and turns it into a job: what to write where and how to call make.
// Everything that reaches the file system or make is checked here; see docs in compiler/README.md.

const names = require('./names');
const { types, targets } = require('./types');

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function bad(message) {
  return new RequestError(400, message);
}

function intIn(val, lo, hi, what) {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < lo || val > hi) {
    throw bad(what + ' must be a whole number from ' + lo + ' to ' + hi);
  }
  return val;
}

function parameters(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 64) throw bad('parameters must be a list of at most 64');
  return list.map((p, i) => {
    const what = 'parameters[' + i + ']';
    if (!p || typeof p !== 'object') throw bad(what + ' must be an object');
    if (p.type !== 'float' && p.type !== 'bool') throw bad(what + '.type must be "float" or "bool"');
    if (p.io !== 'input' && p.io !== 'output') throw bad(what + '.io must be "input" or "output"');
    if (typeof p.name !== 'string' || p.name.length < 1 || p.name.length > 255) {
      throw bad(what + '.name must be 1 to 255 characters');
    }
    // Buttons are stored from 80 and written as id - 76 (metadata.js), so they start at 76.
    const id = p.type === 'bool' ? intIn(p.id, 76, 331, what + '.id') : intIn(p.id, 0, 255, what + '.id');
    return { id, name: p.name, io: p.io, type: p.type };
  });
}

function files(list, type, cfg) {
  if (!Array.isArray(list) || list.length < 1) throw bad('files must be a list of at least one file');
  if (list.length > cfg.maxFiles) throw bad('at most ' + cfg.maxFiles + ' files');
  const seen = {};
  return list.map((f, i) => {
    const what = 'files[' + i + ']';
    if (!f || typeof f !== 'object') throw bad(what + ' must be an object');
    if (!names.isSafeFileName(f.name)) throw bad(what + '.name is not an allowed file name');
    const ext = names.extension(f.name);
    if (type.extensions.indexOf(ext) === -1) {
      throw bad(what + '.name: extension "' + ext + '" is not one of ' + type.extensions.join(', '));
    }
    if (seen[f.name.toLowerCase()]) throw bad(what + '.name repeats ' + f.name);
    seen[f.name.toLowerCase()] = true;
    if (typeof f.content !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.content)) {
      throw bad(what + '.content must be base64');
    }
    const content = Buffer.from(f.content, 'base64');
    if (content.length > cfg.maxFileBytes) {
      throw new RequestError(413, what + ' is ' + content.length + ' bytes; the limit is ' + cfg.maxFileBytes);
    }
    return { name: f.name, content };
  });
}

// body: { name, compilationType, inputs, outputs, parameters, files: [{name, content}], main, targets }
function parse(body, cfg) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('the body must be a JSON object');
  const typeName = body.compilationType === undefined ? 'cpp' : body.compilationType;
  if (typeof typeName !== 'string' || !Object.prototype.hasOwnProperty.call(types, typeName)) {
    throw bad('compilationType must be one of ' + Object.keys(types).join(', '));
  }
  const type = types[typeName];
  if (!type.implemented) throw new RequestError(501, 'compilationType "' + typeName + '" is not supported yet');

  if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 255) {
    throw bad('name must be 1 to 255 characters');
  }
  const inputs = body.inputs === undefined ? 2 : intIn(body.inputs, 0, 16, 'inputs');
  const outputs = body.outputs === undefined ? 2 : intIn(body.outputs, 0, 16, 'outputs');
  const fileList = files(body.files, type, cfg);

  // The main file: `main` if given, else the first file (patch-builder.php used the first).
  const main = body.main === undefined ? fileList[0].name : body.main;
  if (!fileList.some(f => f.name === main)) throw bad('main must name one of the files');
  if (type.mainExtensions.indexOf(names.extension(main)) === -1 || !names.isIdentifier(names.baseName(main))) {
    throw bad('main must be <identifier>.' + type.mainExtensions.join('|'));
  }

  const want = body.targets === undefined ? ['sysex', 'web'] : body.targets;
  if (!Array.isArray(want) || want.length < 1 || want.some(t => !Object.prototype.hasOwnProperty.call(targets, t))) {
    throw bad('targets must be a list of ' + Object.keys(targets).join(', '));
  }
  const wanted = Object.keys(targets).filter(t => want.indexOf(t) !== -1);

  return {
    name: body.name.trim(),
    compilationType: typeName,
    inputs,
    outputs,
    parameters: parameters(body.parameters),
    files: fileList,
    main,
    targets: wanted,
  };
}

// The make arguments for a parsed job. No shell: these go straight to execve. Paths are the
// service's own; every other value is a checked number, a checked file name or names.makeName.
function makeArgs(job, dirs, cfg) {
  const type = types[job.compilationType];
  let args = [
    'BUILD=' + dirs.build,
    'PATCHSOURCE=' + dirs.src,
    'PATCHNAME=' + names.makeName(job.name),
    'PATCHIN=' + job.inputs,
    'PATCHOUT=' + job.outputs,
  ].concat(type.makeVars(job.main));
  job.targets.forEach(t => { args = args.concat(targets[t].vars(cfg)); });
  return args.concat(job.targets.map(t => targets[t].make));
}

module.exports = { parse, makeArgs, RequestError };
