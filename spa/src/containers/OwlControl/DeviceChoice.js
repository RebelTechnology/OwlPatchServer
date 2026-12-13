import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { connectToOwl } from 'actions';

// Asked when Connect finds several OWL devices: connects to the one chosen, and to none before.
const DeviceChoice = () => {
  const dispatch = useDispatch();
  const names = useSelector(state => state.owlState && state.owlState.deviceChoice);
  if (!names || !names.length) return null;
  return (
    <div className="device-choice">
      <p>Which device do you want to connect to?</p>
      { names.map(name => (
        <button key={name} className="device-choice-option" onClick={() => dispatch(connectToOwl(name))}>{name}</button>
      ))}
      <button className="device-choice-cancel" onClick={() => dispatch({ type: 'CANCEL_DEVICE_CHOICE' })}>Cancel</button>
    </div>
  );
};

export default DeviceChoice;
