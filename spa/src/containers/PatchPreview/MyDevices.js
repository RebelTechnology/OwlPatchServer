import React, { useEffect, useRef, useState, useCallback } from 'react';
import { connect } from 'react-redux';
import { connectToOwl } from 'actions';
import { fetchDevices, recordDevice, deleteDevice } from 'actions/userDevices';
import { watchMidiPortNames } from 'lib/midiPorts';
import MyDevicesList from './MyDevicesList';

// How long to wait for the device's UID before recording it by port name.
const UID_WAIT_MS = 3000;

// The user's recent devices, for signed-in users: the list is on the Device page. Records each device when it
// connects; with `listed={false}` (the Play tab) it only records them and shows nothing.
export const MyDevices = ({ loggedIn, owlState, connectToOwl, listed = true }) => {
  const [devices, setDevices] = useState([]);
  const [detectedNames, setDetectedNames] = useState([]);
  const connections = owlState.connections || [];
  const connectedNames = connections.map(c => c.name);
  // The connections as far as recording them goes; a change of this string re-runs the effect below.
  const recordKey = connections.map(c => [c.id, c.name, c.uuid || '', c.firmWareVersion || ''].join('|')).join('\n');
  const recorded = useRef({});

  const reload = useCallback(() => (listed ? fetchDevices().then(r => { if (r.ok) setDevices(r.devices); }) : Promise.resolve()), [listed]);

  useEffect(() => { if (loggedIn) reload(); }, [loggedIn, reload]);

  useEffect(() => {
    if (!loggedIn || !listed) return undefined;
    return watchMidiPortNames(setDetectedNames);
  }, [loggedIn, listed]);

  // Record each connection once its UID has arrived, or without it after a short wait.
  useEffect(() => {
    if (!loggedIn) return undefined;
    const timers = [];
    connections.forEach(c => {
      const key = [c.name, c.uuid || '', c.firmWareVersion || ''].join('|');
      if (recorded.current[c.id] === key) return;
      const record = () => {
        recorded.current[c.id] = key;
        recordDevice({ name: c.name, uid: c.uuid, firmware: c.firmWareVersion }).then(r => { if (r.ok) reload(); });
      };
      if (c.uuid) record();
      else timers.push(setTimeout(record, UID_WAIT_MS));
    });
    return () => timers.forEach(clearTimeout);
  }, [loggedIn, recordKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!loggedIn || !listed) return null;
  return (
    <MyDevicesList
      devices={devices}
      detectedNames={detectedNames}
      connectedNames={connectedNames}
      connecting={!!owlState.isRequesting}
      onConnect={device => connectToOwl(device.name)}
      onForget={device => deleteDevice(device.id).then(r => { if (r.ok) setDevices(d => d.filter(x => x.id !== device.id)); })}
    />
  );
};

const mapStateToProps = ({ owlState, currentUser }) => ({ owlState, loggedIn: !!(currentUser && currentUser.loggedIn) });

export default connect(mapStateToProps, { connectToOwl })(MyDevices);
