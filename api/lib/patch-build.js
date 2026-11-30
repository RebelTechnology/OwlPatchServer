'use strict';

const path = require('path');
const fs = require('fs');

const config = require('./config');
const compiler = require('./compiler-client');
const { readSources, SourceError } = require('./patch-sources');

/**
 * Builds of a patch, stored where the PHP builder stored them, so builds made before the move keep working:
 *
 *   SYSEX_PATH/<seoName>.syx
 *   JS_PATH/<seoName>.min.js        (<seoName>.js with JS_BUILD_TYPE=js)
 *   C_PATH/<patchId>/<seoName>.zip  the Heavy C export
 */

const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

const sysexFile = patch => path.join(config.builds.sysexPath, patch.seoName + '.syx');
const jsFile = patch => path.join(config.builds.jsPath, patch.seoName + (config.builds.jsBuildType === 'min' ? '.min' : '') + '.js');
const cFile = patch => path.join(config.builds.cPath, `${patch._id}/${patch.seoName}.zip`);

/**
 * Returns information about available builds.
 *
 * @param {Patch} patch
 * @return {Object}
 */
const getInfo = patch => {

  const result = {
    sysExAvailable: false,
    jsAvailable: false,
    cAvailable: false
  };

  // Get patch SysEx build
  if (fs.existsSync(sysexFile(patch))) {
    result['sysExAvailable'] = true;
    result['sysExLastUpdated'] = fs.statSync(sysexFile(patch)).mtime;
  }

  // Get patch JS build
  if (fs.existsSync(jsFile(patch))) {
    result['jsAvailable'] = true;
    result['jsLastUpdated'] = fs.statSync(jsFile(patch)).mtime;
  }

  // check if C build exists
  if (fs.existsSync(cFile(patch))) {
    result.cAvailable = true;
    result.cLastUpdated = fs.statSync(cFile(patch)).mtime;
  }

  return result;
};

/**
 * Downloads a patch build.
 *
 * @param {Patch} patch
 * @param {PatchModel} patchModel
 * @param {boolean} stream
 * @param {string} format
 * @param {Response} res - Express Response object.
 * @return {Response}
 */
const download = (patch, patchModel, stream, format, res) => {

  // Check if build is available
  let buildFile;
  let filename;

  if (format === 'sysex') {
    buildFile = sysexFile(patch);
  } else if (format === 'js') {
    buildFile = jsFile(patch);
  } else if(format === 'c'){
    buildFile = cFile(patch);
  }
  if (!fs.existsSync(buildFile)) { // FIXME - Move this somewhere else
    throw {
      status: 404,
      public: true,
      message: 'Build file not available for this patch (in ' + format + ' format).'
    };
  }

  // Download file
  filename = path.basename(buildFile);
  if (!stream) {
    res.setHeader('Content-disposition', 'attachment; filename=' + filename);
  }
  if(!stream && format === 'sysex') {
    // increment download count for sysex files
    patchModel.incrementDownloadCount(patch._id);
  }
  
  res.setHeader('Content-length', fs.statSync(buildFile)['size']); // FIXME - Move this somewhere else
  
  if (format === 'sysex') {
    res.setHeader('Content-type', 'application/octet-stream');
  } else if (format === 'js') {
    res.setHeader('Content-type', 'text/javascript');
  } else if (format === 'c'){
    res.setHeader('Content-type', 'application/zip');
  }
  const filestream = fs.createReadStream(buildFile);
  return filestream.pipe(res);
};

const extension = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

/**
 * The compiler's compilation type for a patch. `gen`, `maximilian` and `heavy` (the Heavy C export) are only known
 * from the stored type; otherwise the main file decides, as in patch-builder.php (`.dsp` FAUST, `.pd` Pure Data
 * through Heavy, `.soul`/`.soulpatch` SOUL, anything else C++). A stored `faust`, `pd` or `soul` is kept even when
 * the first file is a C++ wrapper. `pdlang` (a Pd patch for the pdlang compiler, built by the pd-editor in the
 * browser) is also only known from the stored type: a `.pd` main file alone stays `pd` (Heavy).
 */
const compilationTypeOf = (patch, mainFile) => {
  const stored = typeof patch.compilationType === 'string' ? patch.compilationType.toLowerCase() : '';
  if ([ 'gen', 'maximilian', 'heavy', 'faust', 'pd', 'soul', 'pdlang' ].includes(stored)) {
    return stored;
  }
  switch (extension(mainFile)) {
    case 'dsp': return 'faust';
    case 'pd': return 'pd';
    case 'soul':
    case 'soulpatch': return 'soul';
    default: return 'cpp';
  }
};

/** Compilation types the compiler service cannot build for the device (it has no toolchain for them). */
const NO_DEVICE_BUILD = [ 'pdlang' ];

/** Whether `PUT /builds/:id` can build a patch of this compilation type (from compilationTypeOf). */
const hasDeviceBuild = compilationType => !NO_DEVICE_BUILD.includes(compilationType);

/**
 * What the compiler should build for a requested format: both the device build and the (minified) web build by
 * default, only the web build for `js`, as `patch-builder.php` and `--web`. The Heavy C export takes the compiler's
 * default for that type.
 */
const targetsFor = (compilationType, format) => {
  if (compilationType === 'heavy') {
    return undefined;
  }
  return format === 'js' ? [ 'web' ] : [ 'sysex', 'web' ];
};

/** Writes a build next to its final name, then renames it, so a download never sees half a file. */
const writeBuild = (file, base64) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o775 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, Buffer.from(base64, 'base64'), { mode: 0o664 });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
};

/**
 * Stores the outputs of a successful compile. `sysex` and `web` by name; any `.zip` output is the Heavy C export.
 * Returns the names of the outputs that were wanted but missing (`c` for a Heavy C export without a `.zip`).
 */
const storeOutputs = (patch, outputs, targets, compilationType) => {
  const stored = [];
  Object.keys(outputs).forEach(name => {
    let key = name;
    const output = outputs[name];
    if (!output || typeof output.content !== 'string') {
      return;
    }
    let file = null;
    if (key === 'sysex') {
      file = sysexFile(patch);
    } else if (key === 'web') {
      file = jsFile(patch);
    } else if (typeof output.name === 'string' && extension(output.name) === 'zip') {
      file = cFile(patch);
      key = 'c';
    }
    if (file) {
      writeBuild(file, output.content);
      stored.push(key);
    }
  });
  const wanted = compilationType === 'heavy' ? [ 'c' ] : targets;
  return wanted.filter(target => !stored.includes(target));
};

/**
 * Builds a patch with the compiler service and stores the outputs.
 *
 * Resolves to the body the SPA reads from `PUT /builds/:id`:
 * `{ message, stdout, stderr, success, status: 200 }`. A failed compile, or sources that cannot be read, is
 * `success: false` (HTTP 200). Rejects with a public error when the compiler is busy (503) or unavailable (502, 504).
 *
 * @param {Object} patch
 * @param {string} format - 'sysex', 'js' or 'c'
 * @return {Promise<Object>}
 */
const build = async (patch, format) => {
  if (!SAFE_NAME.test(String(patch.seoName))) { // seoNames are [A-Za-z0-9_]; never write anywhere else
    throw { status: 500, message: `Unsafe seoName ${patch.seoName}` };
  }
  const result = (success, stdout, stderr) => ({
    message: success ? 'Compilation succeeded.' : 'Compilation failed.',
    stdout,
    stderr,
    success,
    status: 200, // a failed compilation is still a successful API call
  });

  let files;
  try {
    files = await readSources(patch);
  } catch (e) {
    if (e instanceof SourceError) {
      return result(false, '', e.message + '\n');
    }
    throw e;
  }

  const compilationType = compilationTypeOf(patch, files[0].name);
  const targets = targetsFor(compilationType, format);
  process.stdout.write(`Compiling ${patch._id} (${compilationType}, ${targets ? targets.join('+') : 'default targets'})\n`);
  const answer = await compiler.compile(compiler.toRequest(patch, files, { compilationType, targets }));
  if (!answer.success) {
    return result(false, answer.stdout, answer.stderr);
  }
  const missing = storeOutputs(patch, answer.outputs, targets, compilationType);
  if (missing.length) {
    return result(false, answer.stdout, `${answer.stderr}The compiler returned no ${missing.join(', ')} build.\n`);
  }
  return result(true, answer.stdout, answer.stderr);
};

module.exports = {
  getInfo,
  download,
  build,
  compilationTypeOf,
  hasDeviceBuild,
  targetsFor,
};
