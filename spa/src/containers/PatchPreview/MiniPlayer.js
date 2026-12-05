import React from 'react';
import PropTypes from 'prop-types';
import { MINI_PLAYER_INPUTS } from './audioInputs';

// The audio input of the emulator, as a small player: the input it is on (no input, one of the loops or the
// microphone), previous and next to change it, play to start it and stop to end it. On the Play tab it stands to the left
// of the VU meter, at its height.
const MiniPlayer = ({ value, playing, onPrevious, onNext, onPlay, onStop }) => {
  const current = MINI_PLAYER_INPUTS.find(i => i.value === value) || MINI_PLAYER_INPUTS[0];
  return (
    <div className="mini-player" role="group" aria-label="Audio input">
      <div className="mini-player-title">Audio input</div>
      <div className={'mini-player-track' + (playing ? ' playing' : '')} role="status" data-value={current.value}>{current.label}</div>
      <div className="mini-player-controls">
        <button type="button" className="mini-player-previous" aria-label="Previous input" title="Previous input" onClick={onPrevious}>{'\u23ee'}</button>
        <button type="button" className="mini-player-play" aria-label="Play the input" title="Play the input"
          aria-pressed={!!playing} disabled={!!playing || current.value === 'none'} onClick={onPlay}>{'\u25b6'}</button>
        <button type="button" className="mini-player-stop" aria-label="Stop the input" title="Stop the input"
          disabled={!playing} onClick={onStop}>{'\u25a0'}</button>
        <button type="button" className="mini-player-next" aria-label="Next input" title="Next input" onClick={onNext}>{'\u23ed'}</button>
      </div>
    </div>
  );
};

MiniPlayer.propTypes = {
  value: PropTypes.string,
  playing: PropTypes.bool,
  onPrevious: PropTypes.func,
  onNext: PropTypes.func,
  onPlay: PropTypes.func,
  onStop: PropTypes.func,
};

export default MiniPlayer;
