'use strict';

const path = require('path');
const fs = require('fs');

const config = require('./config');
const compiler = require('./compiler-client');
const { readSources, SourceError } = require('./patch-sources');

/**
 * Builds of a patch, stored where the PHP builder stored them, so builds made before the move keep working:
 *
 *   SYSEX_PATH/<seoName>.syx        the OWL2 build (everything built before the platforms existed is OWL2)
 *   SYSEX_PATH/<seoName>.owl3.syx   the OWL3 build (a seoName has no dot, so no patch can own this name)
 *   JS_PATH/<seoName>.min.js        (<seoName>.js with JS_BUILD_TYPE=js)
 *   C_PATH/<patchId>/<seoName>.zip  the Heavy C export
 */

const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

const PLATFORMS = [ 'OWL2', 'OWL3' ];
const DEFAULT_PLATFORM = 'OWL2';
const MAX_LOG = 64 * 1024;

const sysexFile = (patch, platform = DEFAULT_PLATFORM) =>
  path.join(config.builds.sysexPath, patch.seoName + (platform === DEFAULT_PLATFORM ? '' : `.${platform.toLowerCase()}`) + '.syx');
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
 * @param {string} [platform] - OWL2 (default) or OWL3; only sysex builds have one
 * @return {Response}
 */
const download = (patch, patchModel, stream, format, res, platform = DEFAULT_PLATFORM) => {

  // Check if build is available
  let buildFile;
  let filename;

  if (format === 'sysex') {
    buildFile = sysexFile(patch, platform);
  } else if (format === 'js') {
    buildFile = jsFile(patch);
  } else if(format === 'c'){
    buildFile = cFile(patch);
  }
  if (!fs.existsSync(buildFile)) { // FIXME - Move this somewhere else
    throw {
      status: 404,
      public: true,
      message: 'Build file not available for this patch (in ' + format + ' format' + (format === 'sysex' ? ', ' + platform : '') + ').'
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
 * Nothing is written unless every wanted output is there, so a half answer never replaces a good build (each file
 * is itself written to a temporary name and renamed).
 * Returns the names of the outputs that were wanted but missing (`c` for a Heavy C export without a `.zip`); the
 * names of the outputs stored are in `stored` when none is missing.
 */
const storeOutputs = (patch, outputs, targets, compilationType, platform = DEFAULT_PLATFORM) => {
  const planned = [];
  Object.keys(outputs).forEach(name => {
    let key = name;
    const output = outputs[name];
    if (!output || typeof output.content !== 'string') {
      return;
    }
    let file = null;
    if (key === 'sysex') {
      file = sysexFile(patch, platform);
    } else if (key === 'web' && platform === DEFAULT_PLATFORM) {
      file = jsFile(patch);
    } else if (typeof output.name === 'string' && extension(output.name) === 'zip') {
      file = cFile(patch);
      key = 'c';
    }
    if (file) {
      planned.push({ key, file, content: output.content });
    }
  });
  const wanted = compilationType === 'heavy' ? [ 'c' ] : targets;
  const missing = wanted.filter(target => !planned.some(item => item.key === target));
  if (!missing.length) {
    planned.forEach(item => writeBuild(item.file, item.content));
  }
  return { missing, stored: planned.map(item => item.key) };
};

/** The log kept with a failed attempt: what the compiler printed, cut to its last MAX_LOG characters. */
const failureLog = (stdout, stderr) => {
  const log = `${stdout || ''}${stderr || ''}`;
  return log.length > MAX_LOG ? '...' + log.slice(-MAX_LOG) : log;
};

/**
 * Builds a patch with the compiler service of the platform, stores the outputs and the build record.
 *
 * Resolves to the body the SPA reads from `PUT /builds/:id`:
 * `{ message, stdout, stderr, success, status: 200 }`. A failed compile, or sources that cannot be read, is
 * `success: false` (HTTP 200); it is recorded as a failed attempt and the last good build stays as it was.
 * Rejects with a public error when the compiler is busy (503) or unavailable (502, 504); nothing is recorded then.
 *
 * @param {Object} patch
 * @param {string} format - 'sysex', 'js' or 'c'
 * @param {{platform?: string, builds?: BuildModel}} [options] - OWL2 by default; `builds` records the outcome
 * @return {Promise<Object>}
 */
const build = async (patch, format, { platform = DEFAULT_PLATFORM, builds = null } = {}) => {
  if (!SAFE_NAME.test(String(patch.seoName))) { // seoNames are [A-Za-z0-9_]; never write anywhere else
    throw { status: 500, message: `Unsafe seoName ${patch.seoName}` };
  }
  if (!PLATFORMS.includes(platform)) {
    throw { status: 400, public: true, message: 'Invalid platform.' };
  }
  const result = (success, stdout, stderr) => ({
    message: success ? 'Compilation succeeded.' : 'Compilation failed.',
    stdout,
    stderr,
    success,
    status: 200, // a failed compilation is still a successful API call
  });
  const knownImage = platform === DEFAULT_PLATFORM ? config.legacyBuild.compilerImage : '';
  const fail = async (stdout, stderr, compiler) => {
    if (builds) {
      await builds.recordFailure(patch._id, platform, {
        failedAt: new Date(),
        compilerImage: (compiler && compiler.image) || knownImage,
        log: failureLog(stdout, stderr),
      });
    }
    return result(false, stdout, stderr);
  };

  let files;
  try {
    files = await readSources(patch);
  } catch (e) {
    if (e instanceof SourceError) {
      return fail('', e.message + '\n', null);
    }
    throw e;
  }

  const compilationType = compilationTypeOf(patch, files[0].name);
  if (platform !== DEFAULT_PLATFORM && (compilationType === 'heavy' || format !== 'sysex')) {
    return result(false, '', `There is no ${platform} build of this kind (${compilationType}, ${format}).\n`);
  }
  // Only the OWL2 build makes the web preview and the Heavy C export; a later platform builds its sysex.
  const targets = platform === DEFAULT_PLATFORM ? targetsFor(compilationType, format) : [ 'sysex' ];
  process.stdout.write(`Compiling ${patch._id} for ${platform} (${compilationType}, ${targets ? targets.join('+') : 'default targets'})\n`);
  const answer = await compiler.compile(compiler.toRequest(patch, files, { compilationType, targets, platform }));
  if (!answer.success) {
    return fail(answer.stdout, answer.stderr, answer.compiler);
  }
  const { missing, stored } = storeOutputs(patch, answer.outputs, targets, compilationType, platform);
  if (missing.length) {
    return fail(answer.stdout, `${answer.stderr}The compiler returned no ${missing.join(', ')} build.\n`, answer.compiler);
  }
  // The record describes the device build (or the Heavy export); a web-only build leaves it as it was.
  if (builds && (stored.includes('sysex') || stored.includes('c'))) {
    const info = answer.compiler || {};
    await builds.recordBuild(patch._id, platform, {
      compiledAt: new Date(),
      compilerImage: info.image || '',
      compilerCommit: info.commit || '',
    });
  }
  return result(true, answer.stdout, answer.stderr);
};

/** A short name for a compiler: "OwlProgram v24.1" from a pinned `...:v24.1-owl3@sha256:...`, else its commit. */
const compilerLabel = (image, commit) => {
  const tag = /:(v\d[^@:\s]*?)(?:-owl\d)?@/.exec(String(image || ''));
  if (tag) {
    return `OwlProgram ${tag[1]}`;
  }
  return commit ? `OwlProgram ${String(commit).slice(0, 7)}` : 'unknown compiler';
};

/**
 * Whether a SysEx build exists on disk, for any platform.
 *
 * @param {{seoName: string}} patch
 * @return {boolean}
 */
const hasSysexBuild = patch => PLATFORMS.some(platform => fs.existsSync(sysexFile(patch, platform)));

/**
 * What the API tells about the builds of a patch, per platform.
 *
 * `builds[platform]` is the last good build with its compiler: `{ compiledAt, compilerImage, compilerCommit,
 * compiler }` (`compiler` is the label to show). Only platforms with a build file on disk are listed. A build file
 * with no record (made before the platforms existed) is read as an OWL2 build with the old pinned image
 * (`legacy: true`, `compiledAt` the file's time). `buildFailures[platform]` is the latest failed attempt that is
 * newer than that build, `{ failedAt, compilerImage, log }`, and only when `includeFailures` (the patch's author or
 * an admin).
 *
 * @param {Object} patch
 * @param {Object} records - BuildModel#getForPatch
 * @param {boolean} includeFailures
 * @return {{builds: Object, buildFailures?: Object}}
 */
const describeBuilds = (patch, records, includeFailures) => {
  const builds = {};
  const buildFailures = {};
  PLATFORMS.forEach(platform => {
    const file = sysexFile(patch, platform);
    const record = records[platform] || {};
    let good = null;
    if (fs.existsSync(file)) {
      if (record.build) {
        good = Object.assign({}, record.build);
      } else if (platform === DEFAULT_PLATFORM) {
        good = Object.assign({ compiledAt: fs.statSync(file).mtime }, config.legacyBuild, { legacy: true });
      } else {
        good = { compiledAt: fs.statSync(file).mtime, compilerImage: '', compilerCommit: '' };
      }
      good.compiler = compilerLabel(good.compilerImage, good.compilerCommit);
      builds[platform] = good;
    }
    const failures = record.failures || [];
    const latest = failures[failures.length - 1];
    if (includeFailures && latest && (!good || new Date(latest.failedAt) > new Date(good.compiledAt))) {
      buildFailures[platform] = Object.assign({}, latest, { compiler: compilerLabel(latest.compilerImage, '') });
    }
  });
  return includeFailures ? { builds, buildFailures } : { builds };
};

module.exports = {
  getInfo,
  download,
  build,
  compilationTypeOf,
  hasDeviceBuild,
  targetsFor,
  describeBuilds,
  hasSysexBuild,
  compilerLabel,
  sysexFile,
  storeOutputs,
  failureLog,
  SAFE_NAME,
  PLATFORMS,
  DEFAULT_PLATFORM,
};
