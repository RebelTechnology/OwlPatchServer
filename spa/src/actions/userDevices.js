import { apiRequest } from 'utils';

// The signed-in user's devices (GET and POST /me/devices, DELETE /me/devices/:id). Each resolves to
// { ok: true, ... } or { ok: false, message }; none throws, so a failure never breaks the Play tab.
const call = (path, options, pick) =>
  apiRequest(path, options)
    .then(response => response.json().then(json => {
      if (response.status >= 400 || json.success === false) {
        return { ok: false, message: json.message || 'The request failed.' };
      }
      return Object.assign({ ok: true }, pick(json));
    }))
    .catch(() => ({ ok: false, message: 'The request failed.' }));

export const fetchDevices = () => call('/me/devices', {}, json => ({ devices: json.result || [] }));

// What to send for a connected device: the port name, and the UID and firmware version when the device reported them.
export const recordDevice = ({ name, uid, model, firmware }) => {
  const body = { name };
  if (uid) body.uid = uid;
  if (model) body.model = model;
  if (firmware) body.firmware = firmware;
  return call('/me/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, json => ({ device: json.result }));
};

export const deleteDevice = id => call('/me/devices/' + encodeURIComponent(id), { method: 'DELETE' }, () => ({}));
