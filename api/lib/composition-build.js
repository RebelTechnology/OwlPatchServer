'use strict';

const monk = require('monk');

const compiler = require('./compiler-client');
const Patch = require('./patch');
const patchBuild = require('./patch-build');
const { readSources, SourceError } = require('./patch-sources');
const PatchModel = require('../models/patch');
const BuildModel = require('../models/build');

/**
 * Builds a saved composition (docs/api.md, "Compositions"): the sources of each box are read from the library
 * patch it was made from, the compiler service builds one patch from the descriptor and those sources
 * (compiler/src/composition.js), and the result is stored as a private patch of the composition's owner, which
 * then loads on a device and plays in the web preview like any other patch. Building again replaces the build.
 */

// Which hardware control is which patch parameter: A to H are 0 to 7, then AA to DH from 8, eight to a row.
const controlId = control => {
  if (/^[A-H]$/.test(control)) {
    return control.charCodeAt(0) - 65;
  }
  const match = /^([A-D])([A-H])$/.exec(control);
  return match ? 8 + (match[1].charCodeAt(0) - 65) * 8 + (match[2].charCodeAt(0) - 65) : null;
};

/** The parameters of the built patch: the hardware controls the descriptor assigns, under their names. */
const parametersOf = descriptor => {
  const names = new Map((descriptor.frame.controls || []).map(control => [ control.id, control.name ]));
  return (descriptor.assignments || [])
    .map(assignment => ({ id: controlId(assignment.control), name: names.get(assignment.control) || assignment.control, io: 'input', type: 'float' }))
    .filter(parameter => parameter.id !== null)
    .sort((a, b) => a.id - b.id);
};

const extension = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

/** The main file of a box, as the compiler wants it named: the class file of C++, the .dsp of Faust. */
const mainOf = (patch, files) => {
  const kinds = patchBuild.compilationTypeOf(patch, files[0].name) === 'faust' ? [ 'dsp' ] : [ 'hpp', 'h', 'cpp' ];
  const main = files.find(file => kinds.includes(extension(file.name)));
  return (main || files[0]).name;
};

const mayRead = (user, patch) => !!patch.published || user.isAdmin || (!!patch.author && patch.author.wordpressId === user.wpUserId);

/**
 * The sources of every box. Resolves to `{ boxes }` (id to `{ main, files }`) or `{ errors }`, one per box that
 * cannot be built, each naming the box and the library patch it was made from.
 */
const gatherSources = async (composition, user, patches) => {
  const boxes = {};
  const errors = [];
  for (const box of composition.descriptor.chain) {
    const ref = composition.boxes[box.id];
    const fail = message => errors.push({ box: box.id, message: `Box "${box.id}" (patch "${ref.name}"): ${message}` });
    const patch = await patches.getById(ref.patchId);
    if (!patch) {
      fail('the patch is not in the library any more.');
    } else if (!mayRead(user, patch)) {
      fail('you cannot read the source of this patch.');
    } else {
      try {
        const files = await readSources(patch);
        boxes[box.id] = { main: mainOf(patch, files), files };
      } catch (e) {
        if (!(e instanceof SourceError)) {
          throw e;
        }
        fail(e.message);
      }
    }
  }
  return errors.length ? { errors } : { boxes };
};

/**
 * The errors of the boxes whose source does not compile, as the compiler service reports them (`{ box, errors }`),
 * each naming the box and its library patch and holding only that source's compiler messages.
 */
const compileErrorsOf = (boxErrors, composition) => (boxErrors || [])
  .filter(entry => entry && composition.boxes[entry.box] && Array.isArray(entry.errors) && entry.errors.length)
  .map(entry => {
    const diagnostics = entry.errors.map(String);
    const head = `Box "${entry.box}" (patch "${composition.boxes[entry.box].name}"): the source does not compile.`;
    return { box: entry.box, patch: composition.boxes[entry.box].name, message: `${head}\n${diagnostics.join('\n')}`, diagnostics };
  });

const NAME_SUFFIX_LENGTH = 6;

/** A name for the built patch: the composition's, with its id appended when another patch has the name. */
const patchNameFor = async (composition, patches) => {
  const taken = name => patches.patchNameTaken(name, name.replace(/[^a-z0-9]+/gi, '_'));
  if (!(await taken(composition.name))) {
    return composition.name;
  }
  return `${composition.name} (${String(composition._id).slice(-NAME_SUFFIX_LENGTH)})`;
};

/**
 * The patch that holds the build of a composition: the one it already has, updated to the descriptor, else a new
 * private patch of the owner. Not stored; `isNew` says which.
 */
const patchFor = async (composition, user, patches) => {
  const fields = {
    inputs: composition.descriptor.frame.inputs,
    outputs: composition.descriptor.frame.outputs,
    parameters: parametersOf(composition.descriptor),
  };
  const existing = composition.built ? await patches.getById(composition.built.patchId) : null;
  if (existing) {
    return { patch: Object.assign({}, existing, fields), isNew: false };
  }
  const patch = new Patch();
  Object.assign(patch, fields, {
    name: await patchNameFor(composition, patches),
    author: { wordpressId: user.wpUserId },
    compilationType: 'cpp',
    published: false,
    description: `Built from the composition "${composition.name}".`,
  });
  patch.generateSeoName();
  patch.validate();
  patch.sanitize();
  patch._id = monk.id();
  patch.creationTimeUtc = new Date().getTime();
  return { patch, isNew: true };
};

/**
 * Builds a composition for a platform and stores the result.
 *
 * Resolves to the body `POST /compositions/:id/build` answers, as `PUT /builds/:id` does: `{ success, message,
 * stdout, stderr, status: 200 }`; a box whose source cannot be read, or a compile that fails, is `success: false`
 * (with `errors` naming the boxes in the first case, and in the second when it is a box's source that does not compile); on success also `patchId` and `seoName` of the built patch.
 * Rejects with a public error when the compiler is busy (503) or unavailable (502, 504).
 *
 * @param {Object} composition - as stored
 * @param {Object} user - `res.locals.userInfo`
 * @param {Object} db
 * @param {string} platform - OWL2 or OWL3
 * @param {Object} models - `{ compositions }`, the CompositionModel the build is recorded on
 * @return {Promise<Object>}
 */
const buildComposition = async (composition, user, db, platform, { compositions }) => {
  const patches = new PatchModel(db);
  const result = (success, stdout, stderr, extra) => Object.assign({
    message: success ? 'Compilation succeeded.' : 'Compilation failed.', stdout, stderr, success, status: 200,
  }, extra);

  const sources = await gatherSources(composition, user, patches);
  if (sources.errors) {
    return result(false, '', sources.errors.map(error => error.message).join('\n') + '\n', { errors: sources.errors });
  }

  // The OWL2 build also makes the web build, the preview; a later platform makes its device build only.
  const targets = platform === patchBuild.DEFAULT_PLATFORM ? [ 'sysex', 'web' ] : [ 'sysex' ];
  const answer = await compiler.compile(compiler.toCompositionRequest({
    name: composition.name, descriptor: composition.descriptor, boxes: sources.boxes, targets, platform,
  }));
  if (!answer.success) {
    const errors = compileErrorsOf(answer.boxErrors, composition);
    if (errors.length) {
      return result(false, '', errors.map(error => error.message).join('\n') + '\n', { errors });
    }
    return result(false, answer.stdout, answer.stderr);
  }

  const { patch, isNew } = await patchFor(composition, user, patches);
  const { missing } = patchBuild.storeOutputs(patch, answer.outputs, targets, 'cpp', platform);
  if (missing.length) {
    return result(false, answer.stdout, `${answer.stderr}The compiler returned no ${missing.join(', ')} build.\n`);
  }
  if (isNew) {
    await patches.insert(patch);
  } else {
    await patches.update(patch._id, patch);
  }
  const info = answer.compiler || {};
  await new BuildModel(db).recordBuild(patch._id, platform, {
    compiledAt: new Date(), compilerImage: info.image || '', compilerCommit: info.commit || '',
  });
  await compositions.setBuilt(String(composition.userId), String(composition._id), { patchId: String(patch._id), seoName: patch.seoName });
  return result(true, answer.stdout, answer.stderr, { patchId: String(patch._id), seoName: patch.seoName });
};

const queues = new Map();

/**
 * Runs `task` once the builds of the same composition that were asked for before it have finished, whether they
 * succeeded or not. Builds of one composition therefore never overlap: the first creates the patch and the later
 * ones update it. Builds of different compositions run side by side.
 */
const serialisedPerComposition = (id, task) => {
  const key = String(id);
  const run = (queues.get(key) || Promise.resolve()).catch(() => {}).then(task);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => {
    if (queues.get(key) === tail) {
      queues.delete(key);
    }
  });
  return run;
};

module.exports = { buildComposition, serialisedPerComposition, parametersOf, controlId };
