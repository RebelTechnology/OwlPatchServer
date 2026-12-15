import React, { Component } from 'react';
import PropTypes from 'prop-types';
import Note from './Note/Note';
import Wheel from './Wheel';
import MinusButton from 'components/MinusButton/MinusButton';
import { modeIconStyle, SIDE_COLUMN_STYLE } from 'components/MinusButton/sideIconStyle';
import * as owl from 'lib/owlCmd';
import { createKeyTone, TONE_WAVEFORMS } from 'lib/keyTone';
import { connect } from 'react-redux';
import { subscribeMidiInput } from 'lib/webMidiInput';

export const PITCH_BEND_CENTRE = 8192;
export const PITCH_BEND_MAX = 16383;
export const MOD_WHEEL_CC = 1;
export const KEY_MODES = [
  { id: 'midi', label: 'MIDI' },
  { id: 'sine', label: 'Sine' },
  { id: 'saw', label: 'Saw' },
];

// Octaves on the keyboard: as many as fit the width, about OCTAVE_WIDTH pixels each, out of TOTAL_OCTAVES
// (C1 to B8: octave n starts at note LOWEST_NOTE + 12 n). The octave shift moves the shown range one octave at a
// time, as far as it can go, and the computer keys move with it: they play notes 48-62 at shift 0, shifted by 12 a
// step, and always on keys that are shown (at least two octaves are).
export const OCTAVE_WIDTH = 200;
export const MIN_OCTAVES = 2;
export const MAX_OCTAVES = 7;
export const TOTAL_OCTAVES = 8;
export const DEFAULT_OCTAVES = 5;
export const LOWEST_NOTE = 24;
const transposeStyle = { width: 28, height: 22, padding: 0, fontSize: 10, cursor: 'pointer' };

export const octavesForWidth = width => (
  width > 0
    ? Math.max(MIN_OCTAVES, Math.min(MAX_OCTAVES, Math.round(width / OCTAVE_WIDTH)))
    : DEFAULT_OCTAVES
);

// The first octave shown at shift 0: the computer keys' two octaves (2 and 3) at the top of a narrow keyboard, the
// bottom octave on a wide one.
const homeOctave = count => Math.max(0, 4 - count);

// The octave shifts at which the shown range still moves: [lowest, highest].
export const shiftRange = count => [-homeOctave(count), TOTAL_OCTAVES - count - homeOctave(count)];

export const clampShift = (count, octaveShift) => {
  const [lo, hi] = shiftRange(count);
  return Math.max(lo, Math.min(hi, octaveShift));
};

export const firstOctave = (count, octaveShift) => homeOctave(count) + clampShift(count, octaveShift);

// The octave indicator: the name of the lowest key shown.
export const lowestKeyName = (count, octaveShift) => noteName(LOWEST_NOTE + 12 * firstOctave(count, octaveShift));

// Small icons for the keyboard modes: a MIDI connector, a sine wave and a sawtooth wave.
const ModeIcon = ({ mode }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
    fill="none" stroke="#333" strokeWidth="1.6" strokeLinejoin="round">
    {mode === 'midi' && (
      <g>
        <circle cx="10" cy="10" r="8" />
        <circle cx="5.5" cy="9" r="1" fill="#333" stroke="none" />
        <circle cx="14.5" cy="9" r="1" fill="#333" stroke="none" />
        <circle cx="7" cy="5.5" r="1" fill="#333" stroke="none" />
        <circle cx="13" cy="5.5" r="1" fill="#333" stroke="none" />
        <circle cx="10" cy="4.5" r="1" fill="#333" stroke="none" />
      </g>
    )}
    {mode === 'sine' && <path d="M1 10 C4 0 7 0 10 10 S16 20 19 10" />}
    {mode === 'saw' && <path d="M1 15 L10 5 L10 15 L19 5" />}
  </svg>
);

// The name of a MIDI note, such as C3 or A4 (middle C, note 60, is C4 and note 69 is A4).
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = note => NOTE_NAMES[((note % 12) + 12) % 12] + (Math.floor(note / 12) - 1);

// The columns beside the keys run the full height of the keys: the first control is at the top of the keys and the
// last at the bottom, with the rest spread between them. The keys' own height follows from their width, so the
// columns only ever make the keyboard taller, and the keys then stretch to the same height.
export { SIDE_COLUMN_STYLE };

// A sustain pedal.
const PedalIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
    fill="none" stroke="#333" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 17 L17 17 L15 9 L5 9 Z" fill="#ddd" />
    <path d="M10 9 L10 4 M6 4 L14 4" />
  </svg>
);

class MidiKeyboard extends Component {

  constructor(props){
    super(props);

    this.state = {
      // The page can hold the mode (`mode`, `onModeChange`), so it stays the same when the keyboard is mounted again on
      // another tab.
      mode: KEY_MODES.some(m => m.id === props.mode) ? props.mode : 'midi',
      mouseIsDown: false,
      notesDown: [],
      midiNotes: [],
      heldNotes: [],
      sustain: false,
      octaveShift: 0,
      octaves: DEFAULT_OCTAVES,
      expanded: true,
      pitchBend: PITCH_BEND_CENTRE,
      modulation: 0,
      whiteKeyList: [
        {x: 0, note: 24},
        {x: 80, note: 26},
        {x: 160, note: 28},
        {x: 240, note: 29},
        {x: 320, note: 31},
        {x: 400, note: 33},
        {x: 480, note: 35},
      ],
      blackKeyList: [
        {x: 60, note: 25},
        {x: 140, note: 27},
        {x: 300, note: 30},
        {x: 380, note: 32},
        {x: 460, note: 34}
      ],
    };

    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.measure = this.measure.bind(this);
    this.ignoredKeys = new Set();

  }

  handleMidiKeyboardMouseDown(e){
    e.preventDefault();

    this.setState({
      mouseIsDown: true
    });
  }

  handleMidiKeyboardMouseUp(){
    this.setState({
      mouseIsDown: false
    });
  }

  // The tone for the current mode, created on first use for the patch instance.
  getTone(){
    const { mode } = this.state;
    const instance = this.props.webAudioPatch.instance;
    if(!TONE_WAVEFORMS[mode] || !instance || !instance.audioContext || !instance.inputTarget){
      return null;
    }
    if(!this.tone || this.tone.waveform !== TONE_WAVEFORMS[mode] || this.toneInstance !== instance){
      this.tone && this.tone.allOff();
      const create = this.props.createTone || createKeyTone;
      this.tone = create(instance.audioContext, instance.inputTarget, TONE_WAVEFORMS[mode]);
      this.toneInstance = instance;
      this.tone.setPitchBend && this.tone.setPitchBend(this.state.pitchBend);
    }
    return this.tone;
  }

  holdNote(note){
    this.setState(({ heldNotes }) => ({
      heldNotes: heldNotes.indexOf(note) === -1 ? [...heldNotes, note] : heldNotes
    }));
  }

  releaseHeldNote(note){
    if(this.state.heldNotes.indexOf(note) === -1){
      return;
    }
    this.setState(({ heldNotes }) => ({
      heldNotes: heldNotes.filter(n => n !== note)
    }));
    this.handleNoteOff(note);
  }

  releaseAllHeldNotes(){
    const { heldNotes } = this.state;
    this.setState({ heldNotes: [] });
    heldNotes.forEach(note => this.handleNoteOff(note));
  }

  // The sustain pedal is enabled while any note is sustained. Clicking it when it is not enabled
  // sustains every note played (and those sounding now) until it is clicked again.
  isSustaining(){
    return this.state.sustain || this.state.heldNotes.length > 0;
  }

  toggleSustain(){
    if(this.isSustaining()){
      this.setState({ sustain: false });
      this.releaseAllHeldNotes();
      return;
    }
    this.setState(({ notesDown, heldNotes }) => ({
      sustain: true,
      heldNotes: [...heldNotes, ...notesDown.filter(n => heldNotes.indexOf(n) === -1)]
    }));
  }

  setMode(mode){
    // held notes are released in the mode they were played in
    this.releaseAllHeldNotes();
    this.tone && this.tone.allOff();
    this.tone = null;
    this.setState({ mode });
    if(this.props.onModeChange) this.props.onModeChange(mode);
  }

  // The keys go to a connected device too, unless this keyboard is only for the emulator (the Compare tab).
  deviceConnected(){
    return !this.props.emulatorOnly && !!this.props.owlState.isConnected;
  }

  handleNoteOn(note){
    const { webAudioPatch } = this.props;
    const isConnected = this.deviceConnected();

    if(this.state.mode !== 'midi'){
      const tone = this.getTone();
      tone && tone.noteOn(note);
      return;
    }

    isConnected && owl.sendNoteOn(note, 100);
    webAudioPatch.instance && webAudioPatch.instance.processMidi(0x90, note, 100);
  }

  handleNoteOff(note){
    const { webAudioPatch } = this.props;
    const isConnected = this.deviceConnected();

    if(this.state.mode !== 'midi'){
      this.tone && this.tone.noteOff(note);
      return;
    }

    isConnected && owl.sendNoteOff(note, 100);
    webAudioPatch.instance && webAudioPatch.instance.processMidi(0x80, note, 100);
  }

  // Only MIDI mode sends MIDI: Sine and Saw play their own tone and send nothing.
  sendMidi(status, d1, d2, sendToDevice){
    if(this.state.mode !== 'midi'){
      return;
    }
    const { webAudioPatch } = this.props;
    const isConnected = this.deviceConnected();

    isConnected && sendToDevice();
    webAudioPatch.instance && webAudioPatch.instance.processMidi(status, d1, d2);
  }

  handlePitchBend(value){
    const v = Math.max(0, Math.min(PITCH_BEND_MAX, Math.round(Number(value))));
    this.setState({ pitchBend: v });
    // Sine and Saw bend their own tone; MIDI mode sends the bend on
    if(this.state.mode !== 'midi' && this.tone && this.tone.setPitchBend){
      this.tone.setPitchBend(v);
    }
    this.sendMidi(0xE0, v & 0x7F, v >> 7, () => owl.sendPitchBend(v));
  }

  // The pitch bend control springs back to centre when released.
  releasePitchBend(){
    if(this.state.pitchBend !== PITCH_BEND_CENTRE){
      this.handlePitchBend(PITCH_BEND_CENTRE);
    }
  }

  handleModulation(value){
    const v = Math.max(0, Math.min(127, Math.round(Number(value))));
    this.setState({ modulation: v });
    this.sendMidi(0xB0, MOD_WHEEL_CC, v, () => owl.sendControlChange(MOD_WHEEL_CC, v));
  }

  toggleExpanded(){
    this.setState({ expanded: !this.state.expanded });
  }

  // A computer key plays its note while it is down. With Shift it holds the note, like a shift-click.
  // Pressing a held note's key without Shift releases it, like a click on the held key.
  addNoteDown(note, hold, code){
    hold = hold || this.state.sustain;
    const {
      notesDown,
      heldNotes,
      octaveShift
    } = this.state;

    const noteToAdd = note + (octaveShift * 12);

    if(code && this.ignoredKeys.has(code)){
      return;
    }

    if(!hold && heldNotes.indexOf(noteToAdd) > -1){
      code && this.ignoredKeys.add(code);
      this.releaseHeldNote(noteToAdd);
      return;
    }

    if(hold){
      this.holdNote(noteToAdd);
    }

    if(notesDown.indexOf(noteToAdd) === -1){
      this.setState({
        notesDown: [
          ...notesDown,
          noteToAdd
        ]
      })
    }
  }

  removeNoteDown(note){
    const {
      notesDown,
      octaveShift
    } = this.state;

    const noteToRemove = note + (octaveShift * 12);

    this.setState({
      notesDown: notesDown.filter(note => note !== noteToRemove)
    });
  }

  shiftOctave(amount){
    const {
      octaveShift
    } = this.state;

    if(clampShift(this.state.octaves, octaveShift + amount) !== octaveShift + amount){
      return;
    }

    // Held notes move with the shift: each is released and played again an octave on, and drawn on its new key.
    const { heldNotes } = this.state;
    const moved = heldNotes.map(n => n + amount * 12);
    const kept = moved.filter(n => n >= 0 && n <= 127);
    heldNotes.forEach(n => this.handleNoteOff(n));
    kept.forEach(n => this.handleNoteOn(n));

    this.setState(({ notesDown }) => ({
      octaveShift: octaveShift + amount,
      heldNotes: kept,
      notesDown: notesDown.filter(n => heldNotes.indexOf(n) === -1)
    }));

  }

  handleKeyDown(e) {
    switch(e.code){
      //white keys
      case 'KeyA':
        this.addNoteDown(48, e.shiftKey, e.code);
        return;
      case 'KeyS':
        this.addNoteDown(50, e.shiftKey, e.code);
        return;
      case 'KeyD':
        this.addNoteDown(52, e.shiftKey, e.code);
        return;
      case 'KeyF':
        this.addNoteDown(53, e.shiftKey, e.code);
        return;
      case 'KeyG':
        this.addNoteDown(55, e.shiftKey, e.code);
        return;
      case 'KeyH':
        this.addNoteDown(57, e.shiftKey, e.code);
        return;
      case 'KeyJ':
        this.addNoteDown(59, e.shiftKey, e.code);
        return;
      case 'KeyK':
        this.addNoteDown(60, e.shiftKey, e.code);
        return;
      case 'KeyL':
        this.addNoteDown(62, e.shiftKey, e.code);
        return;
      //black keys
      case 'KeyW':
        this.addNoteDown(49, e.shiftKey, e.code);
        return;
      case 'KeyE':
        this.addNoteDown(51, e.shiftKey, e.code);
        return;
      case 'KeyT':
        this.addNoteDown(54, e.shiftKey, e.code);
        return;
      case 'KeyY':
        this.addNoteDown(56, e.shiftKey, e.code);
        return;
      case 'KeyU':
        this.addNoteDown(58, e.shiftKey, e.code);
        return;
      case 'KeyO':
        this.addNoteDown(61, e.shiftKey, e.code);
        return;
      default:
        return;
    };
  }

  handleKeyUp(e) {
    this.ignoredKeys.delete(e.code);
    switch(e.code){
      case 'KeyA':
        this.removeNoteDown(48);
        return;
      case 'KeyS':
        this.removeNoteDown(50);
        return;
      case 'KeyD':
        this.removeNoteDown(52);
        return;
      case 'KeyF':
        this.removeNoteDown(53);
        return;
      case 'KeyG':
        this.removeNoteDown(55);
        return;
      case 'KeyH':
        this.removeNoteDown(57);
        return;
      case 'KeyJ':
        this.removeNoteDown(59);
        return;
      case 'KeyK':
        this.removeNoteDown(60);
        return;
      case 'KeyL':
        this.removeNoteDown(62);
        return;
      //black keys
      case 'KeyW':
        this.removeNoteDown(49);
        return;
      case 'KeyE':
        this.removeNoteDown(51);
        return;
      case 'KeyT':
        this.removeNoteDown(54);
        return;
      case 'KeyY':
        this.removeNoteDown(56);
        return;
      case 'KeyU':
        this.removeNoteDown(58);
        return;
      case 'KeyO':
        this.removeNoteDown(61);
        return;
      //octave shift keys
      case 'KeyZ':
        this.shiftOctave(-1);
        return;
      case 'KeyX':
        this.shiftOctave(1);
        return;
      default:
        return;
    };
  }

  startListengingToKeyboardEvents(){
    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('keyup', this.handleKeyUp);
  }

  stopListengingToKeyboardEvents(){
    document.removeEventListener('keydown', this.handleKeyDown);
    document.removeEventListener('keyup', this.handleKeyUp);
  }

  UNSAFE_componentWillMount(){
    this.startListengingToKeyboardEvents();
  }

  // Messages from a MIDI controller (lib/webMidiInput has already sent them on): notes show as pressed keys,
  // pitch bend and modulation move the wheels.
  handleControllerMessage(status, d1, d2){
    switch(status & 0xF0){
      case 0x90:
        if(d2 > 0){ this.setMidiNote(d1, true); break; }
        this.setMidiNote(d1, false);
        break;
      case 0x80:
        this.setMidiNote(d1, false);
        break;
      case 0xE0:
        this.setState({ pitchBend: Math.max(0, Math.min(PITCH_BEND_MAX, (d2 << 7) | d1)) });
        break;
      case 0xB0:
        if(d1 === MOD_WHEEL_CC) this.setState({ modulation: Math.max(0, Math.min(127, d2)) });
        break;
      default:
        break;
    }
  }

  setMidiNote(note, down){
    this.setState(({ midiNotes }) => {
      const has = midiNotes.indexOf(note) > -1;
      if(down === has) return null;
      return { midiNotes: down ? [...midiNotes, note] : midiNotes.filter(n => n !== note) };
    });
  }

  // Count the octaves that fit the width of the keys' container.
  measure(){
    if(!this.keysEl){
      return;
    }
    const octaves = octavesForWidth(this.keysEl.clientWidth);
    if(octaves !== this.state.octaves){
      // A wider keyboard moves less: keep the shift where the shown range still moves.
      this.setState(({ octaveShift }) => ({ octaves, octaveShift: clampShift(octaves, octaveShift) }));
    }
  }

  setKeysEl(el){
    if(el === this.keysEl){
      return;
    }
    this.resizeObserver && this.resizeObserver.disconnect();
    this.resizeObserver = null;
    this.keysEl = el;
    if(el){
      this.measure();
      if(typeof ResizeObserver !== 'undefined'){
        this.resizeObserver = new ResizeObserver(this.measure);
        this.resizeObserver.observe(el);
      }
    }
  }

  componentDidMount(){
    this.unsubscribeMidi = subscribeMidiInput((s, a, b) => this.handleControllerMessage(s, a, b));
    window.addEventListener('resize', this.measure);
  }

  visibleOctaves(){
    const { octaves, octaveShift } = this.state;
    const first = firstOctave(octaves, octaveShift);
    return Array.from({ length: octaves }, (_, i) => first + i);
  }

  renderOctave(octaveNumber){
    const {
      whiteKeyList,
      blackKeyList,
      mouseIsDown,
      notesDown,
      midiNotes,
      heldNotes,
      sustain,
      octaves,
      octaveShift
    } = this.state;

    const transform = `translate(${560 * (octaveNumber - firstOctave(octaves, octaveShift))}, 0)`;

    return (
      <g key={octaveNumber} transform={transform} id={`octave-${octaveNumber}`}>
        { whiteKeyList.map((key,i) => {
          const note = key.note + (octaveNumber * 12);
          const noteIsDown = notesDown.indexOf(note) > -1;
          return (
            <Note
              key={i}
              noteIsDown={noteIsDown}
              externalDown={midiNotes.indexOf(note) > -1 || heldNotes.indexOf(note) > -1}
              mouseIsDown={mouseIsDown}
              held={heldNotes.indexOf(note) > -1}
              sustain={sustain}
              onHold={() => this.holdNote(note)}
              onRelease={() => this.releaseHeldNote(note)}
              isWhiteKey
              onNoteOn={() => this.handleNoteOn(note)}
              onNoteOff={() => this.handleNoteOff(note)}
              x={key.x}
            />
          )
        }) }
        { blackKeyList.map((key,i) => {
          const note = key.note + (octaveNumber * 12);
          const noteIsDown = notesDown.indexOf(note) > -1;
          return (
            <Note
              key={i}
              noteIsDown={noteIsDown}
              externalDown={midiNotes.indexOf(note) > -1 || heldNotes.indexOf(note) > -1}
              mouseIsDown={mouseIsDown}
              held={heldNotes.indexOf(note) > -1}
              sustain={sustain}
              onHold={() => this.holdNote(note)}
              onRelease={() => this.releaseHeldNote(note)}
              onNoteOn={() => this.handleNoteOn(note)}
              onNoteOff={() => this.handleNoteOff(note)}
              x={key.x}
            />
          )
        }) }
      </g>
    );
  }

  render(){
    const {
      expanded,
      mode,
      pitchBend,
      modulation,
      octaveShift,
      sustain,
      heldNotes,
      octaves
    } = this.state;
    const sustaining = sustain || heldNotes.length > 0;

    return (
      <div className="midi-keyboard">
        { !expanded &&
          <div className="midi-keyboard-collapsed" style={{display: 'flex', justifyContent: 'flex-end'}}>
            <MinusButton
              className="midi-keyboard-restore"
              collapsed
              minimiseLabel="Minimise keyboard"
              restoreLabel="Restore keyboard"
              style={modeIconStyle(false)}
              onClick={() => this.toggleExpanded()} />
          </div>
        }
        { expanded &&
          <div className="midi-keyboard-body" style={{display: 'flex', alignItems: 'stretch'}}>
            <div className="midi-keyboard-controls" style={{...SIDE_COLUMN_STYLE, padding: '0 6px'}}>
              <div role="group" aria-label="Octave transpose" className="midi-keyboard-transpose"
                style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', marginBottom: 4, flex: 'none'}}>
                <button
                  type="button"
                  aria-label="Octave down"
                  title="Transpose down an octave (Z)"
                  disabled={octaveShift <= shiftRange(octaves)[0]}
                  style={transposeStyle}
                  onClick={() => this.shiftOctave(-1)}>
                  &#9664;
                </button>
                <span className="midi-keyboard-transpose-value" aria-live="polite" title="The lowest key shown" style={{fontSize: 11, minWidth: 28, textAlign: 'center'}}>
                  {lowestKeyName(octaves, octaveShift)}
                </span>
                <button
                  type="button"
                  aria-label="Octave up"
                  title="Transpose up an octave (X)"
                  disabled={octaveShift >= shiftRange(octaves)[1]}
                  style={transposeStyle}
                  onClick={() => this.shiftOctave(1)}>
                  &#9654;
                </button>
              </div>
              <div className="midi-keyboard-wheels" style={{display: 'flex', alignItems: 'stretch', flex: '1 1 auto', minHeight: 0}}>
              <Wheel
                label="Pitch bend"
                caption="Pitch"
                min={0}
                max={PITCH_BEND_MAX}
                value={pitchBend}
                onChange={v => this.handlePitchBend(v)}
                onRelease={() => this.releasePitchBend()}
              />
              <Wheel
                label="Modulation"
                caption="Mod"
                min={0}
                max={127}
                value={modulation}
                onChange={v => this.handleModulation(v)}
              />
              </div>
            </div>
            <div ref={el => this.setKeysEl(el)} className="midi-keyboard-keys" style={{flex: 1, minWidth: 0}}>
              <svg
                style={{cursor: 'pointer', width: '100%', height: '100%', display: 'block'}}
                viewBox={`0 0 ${560 * octaves} 400`}
                preserveAspectRatio="none"
                onMouseDown={e => this.handleMidiKeyboardMouseDown(e)}
                onMouseUp={() => this.handleMidiKeyboardMouseUp()}>
                <defs></defs>

                {this.visibleOctaves().map((octave) => this.renderOctave(octave))}

              </svg>
            </div>
            <div role="group" aria-label="Keyboard mode" className="midi-keyboard-mode" style={{...SIDE_COLUMN_STYLE, marginLeft: 6}}>
              <MinusButton
                className="midi-keyboard-minimise"
                minimiseLabel="Minimise keyboard"
                restoreLabel="Restore keyboard"
                style={modeIconStyle(false)}
                onClick={() => this.toggleExpanded()} />
              {KEY_MODES.map(m => (
                <button
                  key={m.id}
                  type="button"
                  className={'midi-keyboard-mode-icon' + (mode === m.id ? ' selected' : '')}
                  aria-label={m.label}
                  aria-pressed={mode === m.id}
                  title={m.label}
                  style={modeIconStyle(mode === m.id)}
                  onClick={() => this.setMode(m.id)}>
                  <ModeIcon mode={m.id} />
                </button>
              ))}
              <button
                type="button"
                className={'midi-keyboard-sustain' + (sustaining ? ' selected' : '')}
                aria-label="Sustain"
                aria-pressed={sustaining}
                title={sustaining ? 'Release the sustained notes' : 'Sustain all notes (shift-click a key to hold just that note)'}
                style={modeIconStyle(sustaining)}
                onClick={() => this.toggleSustain()}>
                <PedalIcon />
              </button>
            </div>
          </div>
        }
      </div>
    );
  }

  componentWillUnmount(){
    this.unsubscribeMidi && this.unsubscribeMidi();
    window.removeEventListener('resize', this.measure);
    this.resizeObserver && this.resizeObserver.disconnect();
    this.tone && this.tone.allOff();
    this.stopListengingToKeyboardEvents();
  }
}

MidiKeyboard.propTypes = { emulatorOnly: PropTypes.bool, mode: PropTypes.string, onModeChange: PropTypes.func };

const mapStateToProps = ({ owlState, webAudioPatch }) => {
  return {
    owlState,
    webAudioPatch
  }
}

export default connect(mapStateToProps)(MidiKeyboard);
