'use strict';

const router = require('express').Router();

const errorResponse = require('../lib/error-response');
const DeviceModel = require('../models/device');
const { requireUser } = require('../middleware/session');

const TEXT_FIELDS = { name: { max: 100, required: true }, uid: { max: 100 }, model: { max: 100 }, firmware: { max: 100 } };
const OBJECT_ID = /^[0-9a-f]{24}$/;

const invalid = (field, message) => ({ public: true, status: 400, type: 'not_valid', field, message });

/** Validates a POST body into { name, uid?, model?, firmware? }: trimmed single-line text, no control characters. */
const parseDevice = body => {
  const device = {};
  Object.keys(TEXT_FIELDS).forEach(field => {
    const value = body[field];
    if (value === undefined || value === null || value === '') {
      if (TEXT_FIELDS[field].required) {
        throw invalid(field, `The ${field} is required.`);
      }
      return;
    }
    if (typeof value !== 'string') {
      throw invalid(field, `The ${field} must be text.`);
    }
    const text = value.trim();
    if (/[\u0000-\u001f\u007f]/.test(text)) {
      throw invalid(field, `The ${field} must not contain control characters.`);
    }
    if (text.length > TEXT_FIELDS[field].max) {
      throw invalid(field, `The ${field} can be at most ${TEXT_FIELDS[field].max} characters.`);
    }
    if (text) {
      device[field] = text;
    } else if (TEXT_FIELDS[field].required) {
      throw invalid(field, `The ${field} is required.`);
    }
  });
  return device;
};

const publicDevice = d => {
  const out = { id: String(d._id), key: d.key, name: d.name, lastConnectedAt: d.lastConnectedAt, createdAt: d.createdAt };
  [ 'uid', 'model', 'firmware' ].forEach(field => {
    if (d[field]) {
      out[field] = d[field];
    }
  });
  return out;
};

router.use(requireUser('Access denied.'));

/**
 * GET /me/devices   200 { success, result: [ device ] }, most recently connected first.
 */
router.get('/', (req, res) => new DeviceModel(req.db).list(res.locals.userInfo.id)
  .then(devices => res.status(200).json({ success: true, result: devices.map(publicDevice) }))
  .catch(error => errorResponse(error, res)));

/**
 * POST /me/devices   { name, uid?, model?, firmware? }
 * Records a connection of the device: adds it, or updates the one with the same UID (else the same port name).
 * 201 when added, 200 when updated, 409 at the cap.
 */
router.post('/', (req, res) => Promise.resolve()
  .then(() => parseDevice(req.body))
  .then(fields => new DeviceModel(req.db).record(res.locals.userInfo.id, fields))
  .then(({ device, created }) => res.status(created ? 201 : 200).json({ success: true, result: publicDevice(device) }))
  .catch(error => errorResponse(error, res)));

/**
 * DELETE /me/devices/:id   200 { success }, 404 when the user has no such device (also for another user's).
 */
router.delete('/:id', (req, res) => Promise.resolve()
  .then(() => {
    if (!OBJECT_ID.test(req.params.id)) {
      throw { public: true, status: 400, message: 'Invalid device ID.' };
    }
    return new DeviceModel(req.db).remove(res.locals.userInfo.id, req.params.id);
  })
  .then(removed => {
    if (!removed) {
      throw { public: true, status: 404, message: 'Device not found.' };
    }
    return res.status(200).json({ success: true });
  })
  .catch(error => errorResponse(error, res)));

module.exports = router;
