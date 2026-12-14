'use strict';
// Validates a POST /compile body and turns it into a job: what to write where and how to call make.
// Everything that reaches the file system or make is checked here; see docs in compiler/README.md.

const names = require('./names');
const { types, targets } = require('./types');
const composition = require('./composition');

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
// A composition is a descriptor and the sources of its boxes (composition.js), not a list of files.
function parse(body, cfg) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('the body must be a JSON object');
  // A request may name the platform it is for; a service built for another one refuses it rather than
  // build for the wrong device.
  if (body.platform !== undefined && body.platform !== cfg.platform) {
    throw bad('this compiler builds for ' + cfg.platform + ', not ' + JSON.stringify(body.platform));
  }
  const typeName = body.compilationType === undefined ? 'cpp' : body.compilationType;
  if (typeName === 'composition') return composition.parse(body, cfg, RequestError);
  if (typeof typeName !== 'string' || !Object.prototype.hasOwnProperty.call(types, typeName)) {
    throw bad('compilationType must be one of ' + Object.keys(types).concat('composition').join(', '));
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
  // With no `main`, the first file that may be one (the first file when none can: the check below
  // then says so).
  const first = fileList.filter(f => type.mainExtensions.indexOf(names.extension(f.name)) !== -1)[0] || fileList[0];
  const main = body.main === undefined ? first.name : body.main;
  if (!fileList.some(f => f.name === main)) throw bad('main must name one of the files');
  if (typeof main !== 'string' || type.mainExtensions.indexOf(names.extension(main)) === -1 ||
      (type.identifier && !names.isIdentifier(names.baseName(main)))) {
    throw bad('main must be ' + (type.identifier ? '<identifier>' : '<name>') + '.' + type.mainExtensions.join('|'));
  }
  // A class name the type reads from the source (SOUL's [[ main ]] processor or graph) goes to
  // make, so it must be an identifier too.
  const mainClass = type.mainClass ? type.mainClass(main, fileList) : null;
  if (mainClass !== null && !names.isIdentifier(mainClass)) {
    throw bad('the [[ main ]] processor or graph name must be an identifier of at most 100 characters');
  }

  const allowed = Object.keys(targets).filter(t => !targets[t].only || targets[t].only.indexOf(typeName) !== -1);
  const want = body.targets === undefined ? type.defaultTargets : body.targets;
  if (!Array.isArray(want) || want.length < 1 || want.some(t => allowed.indexOf(t) === -1)) {
    throw bad('targets must be a list of ' + allowed.join(', ') + ' for ' + typeName);
  }
  const wanted = Object.keys(targets).filter(t => want.indexOf(t) !== -1);

  return Object.assign({
    name: body.name.trim(),
    compilationType: typeName,
    inputs,
    outputs,
    parameters: parameters(body.parameters),
    files: fileList,
    main,
    targets: wanted,
  }, mainClass === null ? {} : { mainClass });
}

// The make arguments for a parsed job. No shell: these go straight to execve. Paths are the
// service's own; every other value is a checked number, a checked file name or names.makeName.
function makeArgs(job, dirs, cfg) {
  const type = types[job.compilationType];
  let args = [
    'PLATFORM=' + cfg.platform, // the libraries in the image are built for this platform
    'BUILD=' + dirs.build,
    'PATCHSOURCE=' + dirs.src,
    'PATCHNAME=' + names.makeName(job.name),
    'PATCHIN=' + job.inputs,
    'PATCHOUT=' + job.outputs,
  ].concat(type.makeVars(job.main, job));
  job.targets.forEach(t => { args = args.concat(targets[t].vars(cfg)); });
  return args.concat(makeTargets(job));
}

// The make targets for a job's outputs; none when only the Heavy export is wanted.
function makeTargets(job) {
  return job.targets.map(t => targets[t].make).filter(m => m);
}

module.exports = { parse, makeArgs, makeTargets, RequestError };
