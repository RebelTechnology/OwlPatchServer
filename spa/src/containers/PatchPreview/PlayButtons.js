import React from 'react';
import PropTypes from 'prop-types';

// The controls at the top of the Play tab: SOUND, MIDI (or CONNECT) and, as children, RECORD. Sound and MIDI are off
// until switched on.
//
// SOUND is a toggle for the sound output: it reads STOP while the sound is on, and SOUND when it is off, and has no
// state colour of its own (issue75). MIDI is a toggle for MIDI into the emulated patch; while no MIDI device is
// connected the same control reads CONNECT and connects to one.
const PlayButtons = ({
  soundOnly, soundOn, soundLoading, soundDisabled,
  midiOn, midiDisabled,
  deviceConnected, deviceConnecting,
  onToggleSound, onToggleMidi, onConnectDevice,
  children
}) => (
  <div className="play-buttons">
    <button
      className="toggle-sound"
      aria-pressed={!!soundOn}
      aria-busy={!!soundLoading}
      onClick={onToggleSound}
      disabled={soundLoading || soundDisabled}>
      {soundOn ? 'STOP' : 'SOUND'}
    </button>
    { !soundOnly && (deviceConnected ? (
      <button
        className={'toggle-midi' + (midiOn ? ' on' : '')}
        aria-pressed={!!midiOn}
        onClick={onToggleMidi}
        disabled={midiDisabled}>
        MIDI
      </button>
    ) : (
      <button
        className="connect-device"
        onClick={onConnectDevice}
        disabled={deviceConnecting}>
        CONNECT
      </button>
    ))}
    { !soundOnly && children }
  </div>
);

PlayButtons.propTypes = {
  soundOnly: PropTypes.bool,
  soundOn: PropTypes.bool,
  soundLoading: PropTypes.bool,
  soundDisabled: PropTypes.bool,
  midiOn: PropTypes.bool,
  midiDisabled: PropTypes.bool,
  deviceConnected: PropTypes.bool,
  deviceConnecting: PropTypes.bool,
  onToggleSound: PropTypes.func,
  onToggleMidi: PropTypes.func,
  onConnectDevice: PropTypes.func,
  children: PropTypes.node
};

export default PlayButtons;
