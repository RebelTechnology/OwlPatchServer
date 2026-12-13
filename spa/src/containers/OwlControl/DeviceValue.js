import React from 'react';
import PropTypes from 'prop-types';
import styles from './OwlControl.module.css';

// A value the device reports (firmware, error text, UUID, a size). Long values wrap inside their box.
const DeviceValue = ({ children }) => <span className={'device-value ' + styles['device-value']}>{children}</span>;

DeviceValue.propTypes = { children: PropTypes.node };

export default DeviceValue;
