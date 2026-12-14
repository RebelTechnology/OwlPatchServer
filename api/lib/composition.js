'use strict';

const { validate } = require('./composition-descriptor');

const MAX_NAME = 100;
const MAX_BOXES = 32;
const OBJECT_ID = /^[0-9a-f]{24}$/;

const invalid = (field, message, extra) => Object.assign({ public: true, status: 400, type: 'not_valid', field, message }, extra);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Validates the body of POST /compositions and PUT /compositions/:id into { name, descriptor, boxes }.
 *
 * `descriptor` must pass the composition descriptor validator. `boxes` maps each box id of the descriptor's chain
 * to the library patch it was made from, `{ patchId, seoName, name }`: the descriptor itself names no library patch.
 *
 * @throws a public 400 that names the field
 */
const parse = body => {
  const { name, descriptor, boxes } = body || {};
  if (typeof name !== 'string' || !name.trim()) {
    throw invalid('name', 'The name is required.');
  }
  const trimmed = name.trim();
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw invalid('name', 'The name must not contain control characters.');
  }
  if (trimmed.length > MAX_NAME) {
    throw invalid('name', `The name can be at most ${MAX_NAME} characters.`);
  }
  if (!isObject(descriptor)) {
    throw invalid('descriptor', 'The descriptor must be an object.');
  }
  if (Array.isArray(descriptor.chain) && descriptor.chain.length > MAX_BOXES) {
    throw invalid('descriptor', `A composition can have at most ${MAX_BOXES} boxes.`);
  }
  const errors = validate(descriptor);
  if (errors.length) {
    throw invalid('descriptor', 'The descriptor is not valid: ' + errors[0], { errors });
  }
  if (!isObject(boxes)) {
    throw invalid('boxes', 'The boxes must be an object that names the library patch of each box.');
  }
  const ids = descriptor.chain.map(box => box.id);
  const keys = Object.keys(boxes);
  if (keys.length !== ids.length || !ids.every(id => Object.prototype.hasOwnProperty.call(boxes, id))) {
    throw invalid('boxes', 'The boxes must have exactly one entry for each box of the chain.');
  }
  const kept = {};
  ids.forEach(id => {
    const ref = boxes[id];
    const bad = text => invalid('boxes', `Box "${id}": ${text}`);
    if (!isObject(ref)) {
      throw bad('must be an object { patchId, seoName, name }.');
    }
    if (typeof ref.patchId !== 'string' || !OBJECT_ID.test(ref.patchId)) {
      throw bad('patchId must be a patch ID.');
    }
    [ 'seoName', 'name' ].forEach(field => {
      if (typeof ref[field] !== 'string' || !ref[field] || ref[field].length > 255) {
        throw bad(`${field} must be a text of 1 to 255 characters.`);
      }
    });
    kept[id] = { patchId: ref.patchId, seoName: ref.seoName, name: ref.name };
  });
  return { name: trimmed, descriptor, boxes: kept };
};

module.exports = { parse, MAX_NAME, MAX_BOXES };
