import React, { useEffect, useState, useCallback } from 'react';
import { connect } from 'react-redux';
import { connectToOwl } from 'actions';
import { fetchDevices, recordDevice, deleteDevice } from 'actions/userDevices';
import { watchMidiPortNames } from 'lib/midiPorts';
import MyDevicesList from './MyDevicesList';

// How long to wait for the device's UID before recording it by port name.
const UID_WAIT_MS = 3000;

// The user's recent devices on the Play tab, for signed-in users. Records the device when it connects.
export const MyDevices = ({ loggedIn, owlState, connectToOwl }) => {
  const [devices, setDevices] = useState([]);
  const [detectedNames, setDetectedNames] = useState([]);
  const { isConnected, isRequesting, uuid, firmWareVersion, connectedMidiInputPort } = owlState;
  const portName = isConnected && connectedMidiInputPort ? connectedMidiInputPort.name : null;

  const reload = useCallback(() => fetchDevices().then(r => { if (r.ok) setDevices(r.devices); }), []);

  useEffect(() => { if (loggedIn) reload(); }, [loggedIn, reload]);

  useEffect(() => {
    if (!loggedIn) return undefined;
    return watchMidiPortNames(setDetectedNames);
  }, [loggedIn]);

  // Record the connection once the UID has arrived, or without it after a short wait.
  useEffect(() => {
    if (!loggedIn || !portName) return undefined;
    const record = () => recordDevice({ name: portName, uid: uuid, firmware: firmWareVersion }).then(r => { if (r.ok) reload(); });
    if (uuid) {
      record();
      return undefined;
    }
    const timer = setTimeout(record, UID_WAIT_MS);
    return () => clearTimeout(timer);
  }, [loggedIn, portName, uuid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!loggedIn) return null;
  return (
    <MyDevicesList
      devices={devices}
      detectedNames={detectedNames}
      connectedName={portName || undefined}
      connecting={!!isRequesting}
      onConnect={() => connectToOwl()}
      onForget={device => deleteDevice(device.id).then(r => { if (r.ok) setDevices(d => d.filter(x => x.id !== device.id)); })}
    />
  );
};

const mapStateToProps = ({ owlState, currentUser }) => ({ owlState, loggedIn: !!(currentUser && currentUser.loggedIn) });

export default connect(mapStateToProps, { connectToOwl })(MyDevices);
