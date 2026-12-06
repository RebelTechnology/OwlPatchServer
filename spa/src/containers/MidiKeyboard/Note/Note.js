import React, { Component } from 'react';
import PropTypes from 'prop-types';

class Note extends Component {

  constructor(props){
    super(props);
    this.state = {
      noteIsOn: false
    };
  }

  handleNoteOn(){
    this.setState({
      noteIsOn: true
    });

    this.props.onNoteOn();
  }

  handleNoteOff(){
    this.setState({
      noteIsOn: false
    });

    this.props.onNoteOff();
  }

  onMouseEnter(){
    const {
      mouseIsDown,
      held
    } = this.props;

    if(!mouseIsDown || held){
      return;
    }

    this.handleNoteOn();
    this.props.sustain && this.props.onHold();
  }

  onMouseLeave(){
    const {
      mouseIsDown,
      held
    } = this.props;

    if(!mouseIsDown || held){
      return;
    }

    this.handleNoteOff();
  }

  // A click on a held key releases it. A shift-click plays the note and holds it.
  onMouseDown(e){
    this.ignoreMouseUp = false;

    if(this.props.held){
      this.ignoreMouseUp = true;
      this.props.onRelease();
      return;
    }

    this.handleNoteOn();

    if((e && e.shiftKey) || this.props.sustain){
      this.ignoreMouseUp = true;
      this.props.onHold();
    }
  }

  onMouseUp(){
    if(this.ignoreMouseUp){
      this.ignoreMouseUp = false;
      return;
    }

    if(this.props.held){
      return;
    }

    this.handleNoteOff();
  }

  UNSAFE_componentWillReceiveProps(nextProps){
    if(!this.props.noteIsDown && nextProps.noteIsDown){
      this.handleNoteOn();
    }

    // a note held with Shift stays on when its computer key is let go
    if(this.props.noteIsDown && !nextProps.noteIsDown && !this.props.held){
      this.handleNoteOff();
    }

    // released from outside (the Release control): the parent has sent the note off
    if(this.props.held && !nextProps.held){
      this.setState({
        noteIsOn: false
      });
    }
  }

  render(){
    const {
      type,
      isWhiteKey,
      x,
      height,
      width
    } = this.props;

    const {
      noteIsOn
    } = this.state;
    const pressed = noteIsOn || !!this.props.externalDown;

    return (
      <rect
        onMouseUp={ e => this.onMouseUp() }
        onMouseDown={ e => this.onMouseDown(e) }
        onMouseEnter={ e => this.onMouseEnter() }
        onMouseLeave={ e => this.onMouseLeave() }
        stroke={ isWhiteKey ? '#555555' : '979797' }
        fill={ pressed ? '#e19758' : isWhiteKey ? '#FFFFF7' : '4B4B4B' }
        x={x}
        y="0"
        width={ isWhiteKey ? width : Math.floor(width / 2) }
        height={ isWhiteKey ?  height : Math.floor(height * 0.7 )}
      />
    );
  }
}

Note.propTypes = {
  externalDown: PropTypes.bool,
  mouseIsDown: PropTypes.bool,
  onNoteOn: PropTypes.func,
  onNoteOff: PropTypes.func,
  isWhiteKey: PropTypes.bool,
  width: PropTypes.number,
  height: PropTypes.number,
  x: PropTypes.number,
  noteIsDown: PropTypes.bool,
  held: PropTypes.bool,
  sustain: PropTypes.bool,
  onHold: PropTypes.func,
  onRelease: PropTypes.func,
};

Note.defaultProps = {
  x: 0,
  width: 80,
  height: 400,
  onNoteOn: () => {},
  onNoteOff: () => {},
  onHold: () => {},
  onRelease: () => {}
};

export default Note;
