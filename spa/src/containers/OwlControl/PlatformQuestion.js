import React from 'react';
import PropTypes from 'prop-types';
import { PLATFORMS } from 'lib/devicePlatform';

// Asked when the connected device does not say what it is: its builds differ, so the user chooses.
const PlatformQuestion = ({ onChoose }) => (
  <div className="platform-question">
    <p>Which kind of device is this? Patches are built separately for each.</p>
    { PLATFORMS.map(p => (
      <button key={p} className={'platform-' + p.toLowerCase()} style={{ marginRight: 8 }} onClick={() => onChoose(p)}>{p}</button>
    ))}
    <p className="platform-hint">OWL3: Genius, Xibeca. OWL2: Pedal, Modular, Magus, Wizard, Alchemist, Witch, Lich.</p>
  </div>
);

PlatformQuestion.propTypes = { onChoose: PropTypes.func.isRequired };

export default PlatformQuestion;
