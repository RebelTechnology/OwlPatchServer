import React from 'react';
import PropTypes from 'prop-types';
import { MINI_PLAYER_INPUTS } from './audioInputs';
import Selector from '../../components/Selector/Selector';

const ITEMS = MINI_PLAYER_INPUTS.map(i => ({ value: i.value, label: i.label }));

// The audio input of the emulator, as a small player: the input it is on (no input, one of the loops or the
// microphone), previous and next to change it, play to start it and stop to end it. On the Play tab it stands to the left
// of the VU meter, at its height. Clicking the title opens a selector (a menu of the inputs) to choose the input directly.
const MiniPlayer = ({ value, playing, onPrevious, onNext, onPlay, onStop, onSelect }) => {
  const current = MINI_PLAYER_INPUTS.find(i => i.value === value) || MINI_PLAYER_INPUTS[0];
  return (
    <div className="mini-player" role="group" aria-label="Audio input">
      <Selector className="mini-player-selector" titleClass="mini-player-title" menuClass="mini-player-menu"
        label="Audio input" text="Audio input" title="Choose the input" items={ITEMS} value={current.value}
        onChange={v => { if (onSelect) onSelect(v); }} />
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
  onSelect: PropTypes.func,
};

export default MiniPlayer;
