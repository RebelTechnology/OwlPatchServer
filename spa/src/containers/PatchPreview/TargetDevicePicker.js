import React from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { selectTargetDevice } from 'actions';

// Shown only while two or more devices are connected: which one load, store, stats and the rest go to.
export const TargetDevicePicker = ({ connections, targetId, onSelect }) => {
  if (!connections || connections.length < 2) return null;
  return (
    <div className="target-device">
      <label htmlFor="target-device-select">Target device</label>
      <select
        id="target-device-select"
        value={targetId === null || targetId === undefined ? '' : targetId}
        onChange={e => onSelect && onSelect(e.target.value)}>
        {connections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </div>
  );
};

TargetDevicePicker.propTypes = {
  connections: PropTypes.array,
  targetId: PropTypes.string,
  onSelect: PropTypes.func
};

const mapStateToProps = ({ owlState }) => ({ connections: owlState.connections, targetId: owlState.targetId });

export default connect(mapStateToProps, { onSelect: selectTargetDevice })(TargetDevicePicker);
