import React from 'react';
import PropTypes from 'prop-types';

// A simple minus that collapses something and, pressed again, restores it (the Play tab's keyboard, and its audio
// player and meter). Collapsed, it shows a plus (issue116). aria-expanded says which state it is in, and the label and
// title say what the next press does.
export const MINUS_PATH = 'M4 10 L16 10';
export const PLUS_PATH = 'M4 10 L16 10 M10 4 L10 16';

const MinusButton = ({ className, collapsed, minimiseLabel, restoreLabel, controls, onClick, style }) => {
  const label = collapsed ? restoreLabel : minimiseLabel;
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-expanded={!collapsed}
      aria-controls={controls}
      title={label}
      style={style}
      onClick={onClick}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
        fill="none" stroke="#333" strokeWidth="2" strokeLinecap="round">
        <path d={collapsed ? PLUS_PATH : MINUS_PATH} />
      </svg>
    </button>
  );
};

MinusButton.propTypes = {
  className: PropTypes.string,
  collapsed: PropTypes.bool,
  minimiseLabel: PropTypes.string.isRequired,
  restoreLabel: PropTypes.string.isRequired,
  controls: PropTypes.string,
  onClick: PropTypes.func,
  style: PropTypes.object,
};

export default MinusButton;
