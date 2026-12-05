import React from 'react';
import PropTypes from 'prop-types';

// A device is detected when the browser sees a MIDI input port with its name.
export const isDetected = (device, detectedNames) => detectedNames.indexOf(device.name) !== -1;

// The signed-in user's recent devices on the Play tab. Connect is disabled unless the device is detected,
// and for the device that is connected already.
const MyDevicesList = ({ devices, detectedNames, connectedNames, connecting, onConnect, onForget }) => {
  if (!devices || devices.length === 0) return null;
  return (
    <div className="my-devices">
      <p className="my-devices-title">My devices</p>
      <ul>
        {devices.map(device => {
          const connected = (connectedNames || []).indexOf(device.name) !== -1;
          const detected = connected || isDetected(device, detectedNames || []);
          return (
            <li key={device.id} className="my-device">
              <span className="my-device-name">{device.name}</span>
              {device.firmware && <span className="my-device-firmware"> {device.firmware}</span>}
              <span className="my-device-state">{detected ? '' : ' (not detected)'}</span>
              {' '}
              <button
                className="my-device-connect"
                onClick={() => onConnect && onConnect(device)}
                disabled={!detected || connected || !!connecting}>
                {connected ? 'Connected' : 'Connect'}
              </button>
              {' '}
              <button className="my-device-forget" onClick={() => onForget && onForget(device)}>Forget</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

MyDevicesList.propTypes = {
  devices: PropTypes.array,
  detectedNames: PropTypes.array,
  connectedNames: PropTypes.array,
  connecting: PropTypes.bool,
  onConnect: PropTypes.func,
  onForget: PropTypes.func
};

export default MyDevicesList;
