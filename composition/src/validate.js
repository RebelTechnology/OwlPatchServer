'use strict';

const LANGUAGES = ['cpp', 'faust', 'pd', 'pdlang', 'gen', 'soul'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isChannelCount = (v) => Number.isInteger(v) && v >= 1;
const isId = (v) => typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(v);

function checkKeys(errors, obj, path, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`${path}.${key}: unknown field`);
  }
}

function requireField(errors, obj, path, key, test, what) {
  if (!(key in obj)) {
    errors.push(`${path}.${key}: missing field (${what})`);
    return false;
  }
  if (!test(obj[key])) {
    errors.push(`${path}.${key}: must be ${what}, got ${JSON.stringify(obj[key])}`);
    return false;
  }
  return true;
}

function validateFrame(errors, frame) {
  const path = 'frame';
  if (!isObject(frame)) {
    errors.push('frame: missing or not an object');
    return null;
  }
  checkKeys(errors, frame, path, ['inputs', 'outputs', 'blockSize', 'sampleRate', 'controls']);
  requireField(errors, frame, path, 'inputs', isChannelCount, 'an integer channel count of at least 1');
  requireField(errors, frame, path, 'outputs', isChannelCount, 'an integer channel count of at least 1');
  requireField(errors, frame, path, 'blockSize', (v) => Number.isInteger(v) && v >= 1, 'a positive integer');
  requireField(errors, frame, path, 'sampleRate', (v) => isNumber(v) && v > 0, 'a positive number');

  const controls = new Set();
  if (!('controls' in frame)) {
    errors.push(`${path}.controls: missing field (an array of hardware controls)`);
  } else if (!Array.isArray(frame.controls)) {
    errors.push(`${path}.controls: must be an array of hardware controls`);
  } else {
    frame.controls.forEach((c, i) => {
      const cp = `${path}.controls[${i}]`;
      if (!isObject(c)) { errors.push(`${cp}: must be an object`); return; }
      checkKeys(errors, c, cp, ['id', 'name']);
      if (requireField(errors, c, cp, 'id', isId, 'an identifier (letters, digits, _ or -)')) {
        if (controls.has(c.id)) errors.push(`${cp}.id: duplicate hardware control "${c.id}"`);
        controls.add(c.id);
      }
      if ('name' in c && typeof c.name !== 'string') errors.push(`${cp}.name: must be a string`);
    });
  }
  return controls;
}

function validateParameter(errors, p, path, names) {
  if (!isObject(p)) { errors.push(`${path}: must be an object`); return; }
  checkKeys(errors, p, path, ['name', 'min', 'max', 'default', 'unit']);
  if (requireField(errors, p, path, 'name', isId, 'an identifier (letters, digits, _ or -)')) {
    if (names.has(p.name)) errors.push(`${path}.name: duplicate parameter "${p.name}" in this box`);
    names.add(p.name);
  }
  const okMin = requireField(errors, p, path, 'min', isNumber, 'a number');
  const okMax = requireField(errors, p, path, 'max', isNumber, 'a number');
  const okDef = requireField(errors, p, path, 'default', isNumber, 'a number');
  if (!('unit' in p)) errors.push(`${path}.unit: missing field (a string, "" for none)`);
  else if (typeof p.unit !== 'string') errors.push(`${path}.unit: must be a string, got ${JSON.stringify(p.unit)}`);
  if (okMin && okMax && p.min >= p.max) {
    errors.push(`${path}: range is empty, min ${p.min} must be less than max ${p.max}`);
  } else if (okMin && okMax && okDef && (p.default < p.min || p.default > p.max)) {
    errors.push(`${path}.default: ${p.default} is outside the range ${p.min}..${p.max}`);
  }
}

function validateBox(errors, box, i, ids) {
  const path = `chain[${i}]`;
  if (!isObject(box)) { errors.push(`${path}: must be an object`); return null; }
  checkKeys(errors, box, path, ['id', 'language', 'inputs', 'outputs', 'inPlace', 'parameters']);
  if (requireField(errors, box, path, 'id', isId, 'an identifier (letters, digits, _ or -)')) {
    if (ids.has(box.id)) errors.push(`${path}.id: duplicate box id "${box.id}"`);
    ids.add(box.id);
  }
  requireField(errors, box, path, 'language', (v) => LANGUAGES.includes(v), `one of ${LANGUAGES.join(', ')}`);
  requireField(errors, box, path, 'inputs', isChannelCount, 'an integer channel count of at least 1');
  requireField(errors, box, path, 'outputs', isChannelCount, 'an integer channel count of at least 1');
  requireField(errors, box, path, 'inPlace', (v) => typeof v === 'boolean', 'true or false');
  const params = new Map();
  if (!('parameters' in box)) {
    errors.push(`${path}.parameters: missing field (an array, empty for none)`);
  } else if (!Array.isArray(box.parameters)) {
    errors.push(`${path}.parameters: must be an array`);
  } else {
    const names = new Set();
    box.parameters.forEach((p, j) => validateParameter(errors, p, `${path}.parameters[${j}]`, names));
    for (const n of names) params.set(n, true);
  }
  return params;
}

function validateChain(errors, chain, frame) {
  if (!Array.isArray(chain)) {
    errors.push('chain: missing or not an array of boxes');
    return new Map();
  }
  if (chain.length === 0) errors.push('chain: must contain at least one box');
  const ids = new Set();
  const boxes = new Map();
  chain.forEach((box, i) => {
    const params = validateBox(errors, box, i, ids);
    if (params && isId(box.id) && !boxes.has(box.id)) boxes.set(box.id, params);
  });

  const count = (b, k) => (isObject(b) && isChannelCount(b[k]) ? b[k] : null);
  const fi = isObject(frame) && isChannelCount(frame.inputs) ? frame.inputs : null;
  const fo = isObject(frame) && isChannelCount(frame.outputs) ? frame.outputs : null;
  if (chain.length > 0) {
    const first = count(chain[0], 'inputs');
    if (fi !== null && first !== null && first !== fi) {
      errors.push(`chain[0].inputs: ${first} does not match the frame's ${fi} audio input channels`);
    }
    const last = count(chain[chain.length - 1], 'outputs');
    if (fo !== null && last !== null && last !== fo) {
      errors.push(`chain[${chain.length - 1}].outputs: ${last} does not match the frame's ${fo} audio output channels`);
    }
  }
  for (let i = 1; i < chain.length; i++) {
    const out = count(chain[i - 1], 'outputs');
    const inn = count(chain[i], 'inputs');
    if (out !== null && inn !== null && out !== inn) {
      errors.push(`chain[${i}].inputs: ${inn} does not match the ${out} outputs of the previous box "${chain[i - 1].id}"`);
    }
  }
  return boxes;
}

function validateAssignments(errors, assignments, controls, boxes) {
  if (assignments === undefined) return;
  if (!Array.isArray(assignments)) {
    errors.push('assignments: must be an array');
    return;
  }
  const seen = new Set();
  assignments.forEach((a, i) => {
    const path = `assignments[${i}]`;
    if (!isObject(a)) { errors.push(`${path}: must be an object`); return; }
    checkKeys(errors, a, path, ['control', 'targets']);
    if (requireField(errors, a, path, 'control', (v) => typeof v === 'string', 'a hardware control id')) {
      if (controls && !controls.has(a.control)) errors.push(`${path}.control: unknown hardware control "${a.control}"`);
      if (seen.has(a.control)) errors.push(`${path}.control: hardware control "${a.control}" is assigned more than once`);
      seen.add(a.control);
    }
    if (!('targets' in a)) { errors.push(`${path}.targets: missing field (an array of box parameters)`); return; }
    if (!Array.isArray(a.targets) || a.targets.length === 0) {
      errors.push(`${path}.targets: must be a non-empty array`);
      return;
    }
    a.targets.forEach((t, j) => {
      const tp = `${path}.targets[${j}]`;
      if (!isObject(t)) { errors.push(`${tp}: must be an object`); return; }
      checkKeys(errors, t, tp, ['box', 'parameter', 'scale', 'offset']);
      const okBox = requireField(errors, t, tp, 'box', (v) => typeof v === 'string', 'a box id');
      const okParam = requireField(errors, t, tp, 'parameter', (v) => typeof v === 'string', 'a parameter name');
      requireField(errors, t, tp, 'scale', isNumber, 'a number');
      requireField(errors, t, tp, 'offset', isNumber, 'a number');
      if (okBox) {
        if (!boxes.has(t.box)) errors.push(`${tp}.box: unknown box "${t.box}"`);
        else if (okParam && !boxes.get(t.box).has(t.parameter)) {
          errors.push(`${tp}.parameter: box "${t.box}" has no parameter "${t.parameter}"`);
        }
      }
    });
  });
}

// Returns a list of error strings; an empty list means the descriptor is valid.
function validate(descriptor) {
  const errors = [];
  if (!isObject(descriptor)) return ['descriptor: must be a JSON object'];
  checkKeys(errors, descriptor, 'descriptor', ['version', 'frame', 'chain', 'assignments']);
  if (descriptor.version !== 1) {
    errors.push(`version: must be 1, got ${JSON.stringify(descriptor.version)}`);
  }
  const controls = validateFrame(errors, descriptor.frame);
  const boxes = validateChain(errors, descriptor.chain, descriptor.frame);
  validateAssignments(errors, descriptor.assignments, controls, boxes);
  return errors;
}

module.exports = { validate, LANGUAGES };
