import React, { Component } from 'react';
import PropTypes from 'prop-types';

// A vertical synth wheel. Dragging with the mouse or a finger (pointer events cover both)
// changes the value relative to where the drag started: a click or touch without movement
// leaves it as it is, and dragging the full wheel height covers the whole range. The arrow keys, Page
// and Home/End move it too. onRelease is called when the pointer or key is let go, so the
// parent can spring the value back (pitch bend) or leave it (modulation).
//
// The wheel fills the height it is given (the keyboard's), and is at least MIN_WHEEL_HEIGHT.
export const MIN_WHEEL_HEIGHT = 60;

class Wheel extends Component {

  constructor(props){
    super(props);
    this.dragging = false;
    this.el = null;
  }

  valueAt(clientY){
    const { min, max } = this.props;
    const rect = this.el.getBoundingClientRect();
    if(!rect.height){
      return null;
    }
    const delta = (this.startY - clientY) / rect.height * (max - min);
    return Math.round(Math.max(min, Math.min(max, this.startValue + delta)));
  }

  handlePointerDown(e){
    if(e.button){
      return;
    }
    e.preventDefault && e.preventDefault();
    this.dragging = true;
    this.el.setPointerCapture && e.pointerId !== undefined && this.el.setPointerCapture(e.pointerId);
    this.startY = e.clientY;
    this.startValue = this.props.value;
  }

  handlePointerMove(e){
    this.dragging && this.update(e.clientY);
  }

  handlePointerUp(e){
    if(!this.dragging){
      return;
    }
    this.dragging = false;
    this.el.releasePointerCapture && e.pointerId !== undefined && this.el.hasPointerCapture
      && this.el.hasPointerCapture(e.pointerId) && this.el.releasePointerCapture(e.pointerId);
    this.props.onRelease();
  }

  update(clientY){
    const v = this.valueAt(clientY);
    v === null || this.props.onChange(v);
  }

  handleKeyDown(e){
    const { min, max, value, onChange } = this.props;
    const step = Math.max(1, Math.round((max - min) / 32));
    const moves = {
      ArrowUp: value + step, ArrowRight: value + step, PageUp: value + step * 4,
      ArrowDown: value - step, ArrowLeft: value - step, PageDown: value - step * 4,
      Home: min, End: max,
    };
    if(moves[e.key] !== undefined){
      e.preventDefault();
      onChange(Math.max(min, Math.min(max, moves[e.key])));
    }
  }

  handleKeyUp(e){
    if(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)){
      this.props.onRelease();
    }
  }

  render(){
    const { label, min, max, value } = this.props;
    const fraction = (value - min) / (max - min);
    return (
      <div className="midi-keyboard-wheel" style={{display: 'flex', flexDirection: 'column', alignItems: 'center', margin: '0 4px', flex: '1 1 auto', minHeight: 0}}>
        <div
          ref={el => { this.el = el; }}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="vertical"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          style={{
            position: 'relative', width: 30, flex: '1 1 auto', minHeight: MIN_WHEEL_HEIGHT, borderRadius: 6, border: '1px solid #444',
            overflow: 'hidden', cursor: 'ns-resize', touchAction: 'none', userSelect: 'none',
            background: 'repeating-linear-gradient(to bottom, #6b6b6b 0, #6b6b6b 3px, #3d3d3d 3px, #3d3d3d 7px)',
          }}
          onPointerDown={e => this.handlePointerDown(e)}
          onPointerMove={e => this.handlePointerMove(e)}
          onPointerUp={e => this.handlePointerUp(e)}
          onPointerCancel={e => this.handlePointerUp(e)}
          onLostPointerCapture={e => this.handlePointerUp(e)}
          onKeyDown={e => this.handleKeyDown(e)}
          onKeyUp={e => this.handleKeyUp(e)}
          onBlur={e => this.handlePointerUp(e)}>
          <div
            className="midi-keyboard-wheel-grip"
            style={{
              position: 'absolute', left: 0, right: 0, height: 10, pointerEvents: 'none',
              top: `calc(${(1 - fraction) * 100}% - ${(1 - fraction) * 10}px)`,
              background: '#e19758', borderTop: '1px solid #fff', borderBottom: '1px solid #8a4f1c',
            }}
          />
        </div>
        <span style={{fontSize: 11}}>{this.props.caption}</span>
      </div>
    );
  }
}

Wheel.propTypes = {
  label: PropTypes.string.isRequired,
  caption: PropTypes.string,
  min: PropTypes.number.isRequired,
  max: PropTypes.number.isRequired,
  value: PropTypes.number.isRequired,
  onChange: PropTypes.func.isRequired,
  onRelease: PropTypes.func,
};

Wheel.defaultProps = {
  onRelease: () => {},
};

export default Wheel;
