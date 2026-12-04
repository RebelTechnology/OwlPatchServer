import React from 'react';
import PropTypes from 'prop-types';

// The three buttons at the top of the Play tab. Sound and MIDI are off until clicked.
const PlayButtons = ({
  soundEnabled, soundLoading, soundDisabled,
  midiEnabled, midiDisabled,
  deviceConnected, deviceConnecting,
  onEnableSound, onEnableMidi, onConnectDevice
}) => (
  <div className="play-buttons">
    <button
      className="enable-sound"
      onClick={onEnableSound}
      disabled={soundEnabled || soundLoading || soundDisabled}>
      {soundEnabled ? 'Sound enabled' : soundLoading ? 'Enabling sound ...' : 'Enable sound'}
    </button>
    <button
      className="enable-midi"
      onClick={onEnableMidi}
      disabled={midiEnabled || midiDisabled}>
      {midiEnabled ? 'MIDI enabled' : 'Enable MIDI'}
    </button>
    <button
      className="connect-device"
      onClick={onConnectDevice}
      disabled={deviceConnected || deviceConnecting}>
      {deviceConnected ? 'Device connected' : deviceConnecting ? 'Connecting ... ' : 'Connect to Device'}
    </button>
  </div>
);

PlayButtons.propTypes = {
  soundEnabled: PropTypes.bool,
  soundLoading: PropTypes.bool,
  soundDisabled: PropTypes.bool,
  midiEnabled: PropTypes.bool,
  midiDisabled: PropTypes.bool,
  deviceConnected: PropTypes.bool,
  deviceConnecting: PropTypes.bool,
  onEnableSound: PropTypes.func,
  onEnableMidi: PropTypes.func,
  onConnectDevice: PropTypes.func
};

export default PlayButtons;
