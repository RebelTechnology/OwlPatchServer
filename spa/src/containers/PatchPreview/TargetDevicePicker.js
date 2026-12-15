import React from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { selectTargetDevice } from 'actions';
import Selector from '../../components/Selector/Selector';

// Shown only while two or more devices are connected: which one load, store, stats and the rest go to.
export const TargetDevicePicker = ({ connections, targetId, onSelect }) => {
  if (!connections || connections.length < 2) return null;
  const items = connections.map(c => ({ value: c.id, label: c.name }));
  return (
    <div className="target-device">
      <span className="target-device-label">Target device</span>
      <Selector id="target-device-select" label="Target device" items={items} onChange={v => onSelect && onSelect(v)}
        value={targetId === null || targetId === undefined ? '' : targetId} />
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
