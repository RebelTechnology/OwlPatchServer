import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import configureStore from 'redux-mock-store';
import { Provider } from 'react-redux';
import * as owl from 'lib/owlCmd';
import MidiKeyboard, { octavesForWidth, firstOctave, shiftRange, lowestKeyName, noteName, SIDE_COLUMN_STYLE } from './MidiKeyboard';

vi.mock('lib/owlCmd', () => ({
  sendNoteOn: vi.fn(),
  sendNoteOff: vi.fn(),
  sendPitchBend: vi.fn(),
  sendControlChange: vi.fn(),
}));

afterEach(cleanup);

describe('MidiKeyboard pitch bend, modulation and collapse', () => {
  let processMidi;

  const setup = (isConnected = true) => {
    const store = configureStore([])({
      owlState: { isConnected },
      webAudioPatch: { instance: { processMidi } },
    });
    return render(<Provider store={store}><MidiKeyboard /></Provider>);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
  });

  // jsdom has no layout: the wheel is 100px tall from y=100 (top, max) to y=200 (bottom, min).
  const rectSpy = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => (
    { top: 100, bottom: 200, height: 100, left: 0, right: 30, width: 30, x: 0, y: 100 }
  ));
  const drag = (el, y, pointerType = 'mouse') => {
    fireEvent.pointerDown(el, { clientY: y, pointerId: 1, pointerType });
  };

  it('draws pitch bend and modulation as vertical wheels', () => {
    const { getByRole, container } = setup();
    ['Pitch bend', 'Modulation'].forEach(name => {
      const wheel = getByRole('slider', { name });
      expect(wheel.getAttribute('aria-orientation')).toBe('vertical');
    });
    expect(container.querySelectorAll('input[type="range"]').length).toBe(0);
    expect(getByRole('slider', { name: 'Pitch bend' }).getAttribute('aria-valuenow')).toBe('8192');
    expect(getByRole('slider', { name: 'Modulation' }).getAttribute('aria-valuenow')).toBe('0');
  });

  it('sends the full 14-bit pitch bend range to the emulator and the device', () => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    drag(bend, 150);
    fireEvent.pointerMove(bend, { clientY: 0, pointerId: 1 });
    expect(processMidi).toHaveBeenLastCalledWith(0xE0, 0x7F, 0x7F);
    expect(owl.sendPitchBend).toHaveBeenLastCalledWith(16383);
    fireEvent.pointerMove(bend, { clientY: 300, pointerId: 1 });
    expect(processMidi).toHaveBeenLastCalledWith(0xE0, 0x00, 0x00);
    expect(owl.sendPitchBend).toHaveBeenLastCalledWith(0);
    fireEvent.pointerMove(bend, { clientY: 150, pointerId: 1 });
    // back at the start of the drag: 8192 (0x2000): LSB 0, MSB 0x40
    expect(owl.sendPitchBend).toHaveBeenLastCalledWith(8192);
    expect(processMidi).toHaveBeenLastCalledWith(0xE0, 0x00, 0x40);
    spy.mockRestore();
  });

  it('springs pitch bend back to centre (8192) on release, for mouse and touch', () => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    ['mouse', 'touch'].forEach(type => {
      drag(bend, 150, type);
      fireEvent.pointerMove(bend, { clientY: 100, pointerId: 1, pointerType: type });
      expect(bend.getAttribute('aria-valuenow')).toBe('16383');
      fireEvent.pointerUp(bend, { pointerId: 1, pointerType: type });
      expect(processMidi).toHaveBeenLastCalledWith(0xE0, 0x00, 0x40);
      expect(owl.sendPitchBend).toHaveBeenLastCalledWith(8192);
      expect(bend.getAttribute('aria-valuenow')).toBe('8192');
    });
    spy.mockRestore();
  });

  it.each(['mouse', 'touch'])('a %s click on a wheel without movement leaves the value unchanged', type => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    const mod = getByRole('slider', { name: 'Modulation' });
    [[bend, '8192'], [mod, '0']].forEach(([el, value]) => {
      drag(el, 100, type);
      fireEvent.pointerUp(el, { pointerId: 1, pointerType: type });
      drag(el, 190, type);
      fireEvent.pointerUp(el, { pointerId: 1, pointerType: type });
      expect(el.getAttribute('aria-valuenow')).toBe(value);
    });
    expect(owl.sendPitchBend).not.toHaveBeenCalled();
    expect(owl.sendControlChange).not.toHaveBeenCalled();
    expect(processMidi).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it.each(['mouse', 'touch'])('a %s drag moves the modulation wheel relative to where it started', type => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const mod = getByRole('slider', { name: 'Modulation' });
    // from the bottom (value 0) a drag of a quarter of the height up is a quarter of the range
    drag(mod, 190, type);
    fireEvent.pointerMove(mod, { clientY: 165, pointerId: 1, pointerType: type });
    expect(mod.getAttribute('aria-valuenow')).toBe(String(Math.round(127 / 4)));
    fireEvent.pointerUp(mod, { pointerId: 1, pointerType: type });
    // a second drag starts from the value the wheel was left at, wherever it is grabbed
    drag(mod, 120, type);
    fireEvent.pointerMove(mod, { clientY: 145, pointerId: 1, pointerType: type });
    expect(mod.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.pointerUp(mod, { pointerId: 1, pointerType: type });
    // the drag is clamped to the range
    drag(mod, 190, type);
    fireEvent.pointerMove(mod, { clientY: -500, pointerId: 1, pointerType: type });
    expect(mod.getAttribute('aria-valuenow')).toBe('127');
    fireEvent.pointerUp(mod, { pointerId: 1, pointerType: type });
    spy.mockRestore();
  });

  it('keeps the pitch bend wheel in place while it is not dragged', () => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    fireEvent.pointerMove(bend, { clientY: 100, pointerId: 1 });
    expect(owl.sendPitchBend).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('holds the modulation value after release and sends it as CC1 to the emulator and the device', () => {
    const spy = rectSpy();
    const { getByRole } = setup();
    const mod = getByRole('slider', { name: 'Modulation' });
    drag(mod, 200, 'touch');
    fireEvent.pointerMove(mod, { clientY: 200 - 100 * 64 / 127, pointerId: 1, pointerType: 'touch' });
    expect(processMidi).toHaveBeenLastCalledWith(0xB0, 1, 64);
    expect(owl.sendControlChange).toHaveBeenLastCalledWith(1, 64);
    fireEvent.pointerUp(mod, { pointerId: 1, pointerType: 'touch' });
    expect(mod.getAttribute('aria-valuenow')).toBe('64');
    expect(owl.sendControlChange).toHaveBeenCalledTimes(1);
    drag(mod, 150);
    fireEvent.pointerMove(mod, { clientY: 0, pointerId: 1 });
    expect(owl.sendControlChange).toHaveBeenLastCalledWith(1, 127);
    fireEvent.pointerMove(mod, { clientY: 500, pointerId: 1 });
    expect(owl.sendControlChange).toHaveBeenLastCalledWith(1, 0);
    spy.mockRestore();
  });

  it('moves the wheels with the arrow keys and springs pitch bend back on key up', () => {
    const { getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    fireEvent.keyDown(bend, { key: 'ArrowUp' });
    expect(Number(bend.getAttribute('aria-valuenow'))).toBeGreaterThan(8192);
    fireEvent.keyUp(bend, { key: 'ArrowUp' });
    expect(bend.getAttribute('aria-valuenow')).toBe('8192');
    const mod = getByRole('slider', { name: 'Modulation' });
    fireEvent.keyDown(mod, { key: 'End' });
    fireEvent.keyUp(mod, { key: 'End' });
    expect(mod.getAttribute('aria-valuenow')).toBe('127');
  });

  it('does not send to the device when none is connected', () => {
    const spy = rectSpy();
    const { getByRole } = setup(false);
    const mod = getByRole('slider', { name: 'Modulation' });
    drag(mod, 200);
    fireEvent.pointerMove(mod, { clientY: 0, pointerId: 1 });
    expect(processMidi).toHaveBeenCalledWith(0xB0, 1, 127);
    expect(owl.sendControlChange).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('collapses and expands the keyboard with its controls', () => {
    const { container, getByRole, queryByRole } = setup();
    expect(container.querySelector('svg[viewBox$=" 400"]')).not.toBeNull();
    expect(queryByRole('slider', { name: 'Pitch bend' })).not.toBeNull();
    expect(queryByRole('button', { name: /hide keyboard|show keyboard/i })).toBeNull();
    const order = ['Minimise keyboard', 'MIDI', 'Sine', 'Saw', 'Sustain'].map(n => (
      container.querySelector(`[aria-label="${n}"]`)));
    order.forEach((el, i) => i && expect(order[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
    const minus = container.querySelector('.midi-keyboard-minimise');
    expect(minus.querySelectorAll('path').length).toBe(1);
    expect(minus.querySelector('path').getAttribute('d')).toBe('M4 10 L16 10');
    fireEvent.click(getByRole('button', { name: 'Minimise keyboard' }));
    expect(container.querySelector('.midi-keyboard-restore path').getAttribute('d')).toBe('M4 10 L16 10 M10 4 L10 16'); // a plus
    expect(queryByRole('button', { name: 'Minimise keyboard' })).toBeNull();
    expect(container.querySelector('svg[viewBox$=" 400"]')).toBeNull();
    expect(queryByRole('slider', { name: 'Pitch bend' })).toBeNull();
    expect(queryByRole('slider', { name: 'Modulation' })).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Restore keyboard' }));
    expect(queryByRole('button', { name: 'Restore keyboard' })).toBeNull();
    expect(container.querySelector('svg[viewBox$=" 400"]')).not.toBeNull();
    expect(queryByRole('slider', { name: 'Modulation' })).not.toBeNull();
  });
});

// The controls beside the keys are laid out vertically to the full height of the keys. jsdom has no layout, so
// these test the layout rule: the columns stretch to the row, put their first control at the top and their last at the
// bottom, and the keys stretch to the same height.
describe('MidiKeyboard side columns', () => {
  const setup = () => render(<Provider store={configureStore([])({ owlState: { isConnected: true }, webAudioPatch: { instance: {} } })}><MidiKeyboard /></Provider>);

  it('lays the wheels, transpose, modes and sustain out in two columns that run the height of the keys', () => {
    const { container } = setup();
    const body = container.querySelector('.midi-keyboard-body');
    const left = container.querySelector('.midi-keyboard-controls');
    const right = container.querySelector('.midi-keyboard-mode');
    const keys = container.querySelector('.midi-keyboard-keys');
    expect(body.style.alignItems).toBe('stretch');
    [left, right].forEach(col => {
      expect(col.style.display).toBe('flex');
      expect(col.style.flexDirection).toBe('column');
      expect(col.style.justifyContent).toBe('space-between');
      expect(col.style.alignSelf).toBe('stretch');
    });
    expect(SIDE_COLUMN_STYLE.justifyContent).toBe('space-between');
    expect(body.children[0]).toBe(left);
    expect(body.children[1]).toBe(keys);
    expect(body.children[2]).toBe(right);
    const svg = keys.querySelector('svg');
    expect(svg.style.height).toBe('100%');
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
  });

  it('puts the transpose at the top of the left column, the wheels filling the rest, and the minus at the top and sustain at the bottom of the right', () => {
    const { container } = setup();
    const left = container.querySelector('.midi-keyboard-controls');
    const right = container.querySelector('.midi-keyboard-mode');
    expect(left.firstElementChild.className).toBe('midi-keyboard-transpose');
    const wheels = left.querySelector('.midi-keyboard-wheels');
    expect(left.lastElementChild).toBe(wheels);
    expect(wheels.style.flex).toBe('1 1 auto');
    left.querySelectorAll('.midi-keyboard-wheel').forEach(w => expect(w.style.flex).toBe('1 1 auto'));
    expect(right.firstElementChild.className).toContain('midi-keyboard-minimise');
    expect(right.lastElementChild.className).toContain('midi-keyboard-sustain');
    // no fixed gaps that would keep the ends off the top and bottom of the keys
    [...right.children].forEach(b => { expect(b.style.marginTop).toBe(''); expect(b.style.marginBottom).toBe(''); });
  });
});

describe('MidiKeyboard modes', () => {
  let processMidi, tone, createTone, instance;

  const setup = (isConnected = true) => {
    instance = { processMidi, audioContext: { ctx: 1 }, inputTarget: { node: 1 } };
    const store = configureStore([])({
      owlState: { isConnected },
      webAudioPatch: { instance },
    });
    return render(
      <Provider store={store}><MidiKeyboard createTone={createTone} /></Provider>
    );
  };

  // The first white key of the first octave is note 24.
  const firstKey = container => container.querySelector('svg rect');

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
    tone = { noteOn: vi.fn(), noteOff: vi.fn(), allOff: vi.fn(), waveform: 'sine' };
    createTone = vi.fn((ctx, target, waveform) => { tone.waveform = waveform; return tone; });
  });

  it('defaults to MIDI and sends notes to the patch and the device, no tone', () => {
    const { container, getByLabelText } = setup();
    expect(getByLabelText('MIDI').getAttribute('aria-pressed')).toBe('true');
    fireEvent.mouseDown(firstKey(container));
    expect(owl.sendNoteOn).toHaveBeenCalledWith(24, 100);
    expect(processMidi).toHaveBeenCalledWith(0x90, 24, 100);
    fireEvent.mouseUp(firstKey(container));
    expect(owl.sendNoteOff).toHaveBeenCalledWith(24, 100);
    expect(processMidi).toHaveBeenCalledWith(0x80, 24, 100);
    expect(createTone).not.toHaveBeenCalled();
  });

  const pressed = (getByLabelText, label) => getByLabelText(label).getAttribute('aria-pressed') === 'true';

  it('switches between the three modes with the icons', () => {
    const { getByLabelText } = setup();
    fireEvent.click(getByLabelText('Sine'));
    expect(pressed(getByLabelText, 'Sine')).toBe(true);
    expect(pressed(getByLabelText, 'MIDI')).toBe(false);
    expect(pressed(getByLabelText, 'Saw')).toBe(false);
    fireEvent.click(getByLabelText('Saw'));
    expect(pressed(getByLabelText, 'Saw')).toBe(true);
    expect(pressed(getByLabelText, 'Sine')).toBe(false);
    fireEvent.click(getByLabelText('MIDI'));
    expect(pressed(getByLabelText, 'MIDI')).toBe(true);
    expect(pressed(getByLabelText, 'Saw')).toBe(false);
  });

  it('has a tooltip on each mode icon and no radio buttons', () => {
    const { container, getByLabelText } = setup();
    ['MIDI', 'Sine', 'Saw'].forEach(label => {
      const icon = getByLabelText(label);
      expect(icon.tagName).toBe('BUTTON');
      expect(icon.getAttribute('title')).toBe(label);
    });
    expect(container.querySelectorAll('input[type="radio"]').length).toBe(0);
    expect(container.querySelectorAll('[role="radio"]').length).toBe(0);
  });

  it.each([['Sine', 'sine'], ['Saw', 'sawtooth']])('%s mode plays a tone on the patch input and sends no MIDI', (label, waveform) => {
    const { container, getByLabelText } = setup();
    fireEvent.click(getByLabelText(label));
    fireEvent.mouseDown(firstKey(container));
    expect(createTone).toHaveBeenCalledWith(instance.audioContext, instance.inputTarget, waveform);
    expect(tone.noteOn).toHaveBeenCalledWith(24);
    fireEvent.mouseUp(firstKey(container));
    expect(tone.noteOff).toHaveBeenCalledWith(24);
    expect(owl.sendNoteOn).not.toHaveBeenCalled();
    expect(owl.sendNoteOff).not.toHaveBeenCalled();
    expect(processMidi).not.toHaveBeenCalled();
  });

  it.each(['Sine', 'Saw'])('%s mode sends no MIDI for the wheels either, MIDI mode still does', label => {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => (
      { top: 100, bottom: 200, height: 100, left: 0, right: 30, width: 30, x: 0, y: 100 }
    ));
    const { container, getByLabelText, getByRole } = setup();
    const bend = getByRole('slider', { name: 'Pitch bend' });
    const mod = getByRole('slider', { name: 'Modulation' });
    const wheels = () => {
      [bend, mod].forEach(w => {
        fireEvent.pointerDown(w, { clientY: 200, pointerId: 1 });
        fireEvent.pointerMove(w, { clientY: 100, pointerId: 1 });
        fireEvent.pointerUp(w, { pointerId: 1 });
      });
    };
    const noMidi = () => {
      expect(processMidi).not.toHaveBeenCalled();
      [owl.sendNoteOn, owl.sendNoteOff, owl.sendPitchBend, owl.sendControlChange]
        .forEach(f => expect(f).not.toHaveBeenCalled());
    };
    fireEvent.click(getByLabelText(label));
    wheels();
    fireEvent.mouseDown(firstKey(container));
    fireEvent.mouseUp(firstKey(container));
    fireEvent.keyDown(bend, { key: 'ArrowUp' });
    fireEvent.keyUp(bend, { key: 'ArrowUp' });
    noMidi();
    expect(mod.getAttribute('aria-valuenow')).toBe('127');
    fireEvent.click(getByLabelText('MIDI'));
    wheels();
    expect(owl.sendPitchBend).toHaveBeenCalled();
    expect(owl.sendControlChange).toHaveBeenCalledWith(1, 127);
    expect(processMidi).toHaveBeenCalledWith(0xB0, 1, 127);
    spy.mockRestore();
  });

  it('releases held tones when the mode changes', () => {
    const { container, getByLabelText } = setup();
    fireEvent.click(getByLabelText('Sine'));
    fireEvent.mouseDown(firstKey(container));
    fireEvent.click(getByLabelText('MIDI'));
    expect(tone.allOff).toHaveBeenCalled();
  });
});

describe('MidiKeyboard shift-click hold', () => {
  let processMidi, tone, createTone;

  const setup = () => {
    const instance = { processMidi, audioContext: { ctx: 1 }, inputTarget: { node: 1 } };
    const store = configureStore([])({
      owlState: { isConnected: true },
      webAudioPatch: { instance },
    });
    return render(
      <Provider store={store}><MidiKeyboard createTone={createTone} /></Provider>
    );
  };

  const firstKey = container => container.querySelector('svg rect');

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
    tone = { noteOn: vi.fn(), noteOff: vi.fn(), allOff: vi.fn(), waveform: 'sine' };
    createTone = vi.fn((ctx, target, waveform) => { tone.waveform = waveform; return tone; });
  });

  // note on and note off as seen in each mode
  const modes = {
    MIDI: {
      on: () => expect(owl.sendNoteOn).toHaveBeenCalledWith(24, 100),
      onCount: () => owl.sendNoteOn.mock.calls.length,
      offCount: () => owl.sendNoteOff.mock.calls.length,
    },
    Sine: {
      on: () => expect(tone.noteOn).toHaveBeenCalledWith(24),
      onCount: () => tone.noteOn.mock.calls.length,
      offCount: () => tone.noteOff.mock.calls.length,
    },
    Saw: {
      on: () => expect(tone.noteOn).toHaveBeenCalledWith(24),
      onCount: () => tone.noteOn.mock.calls.length,
      offCount: () => tone.noteOff.mock.calls.length,
    },
  };

  describe.each(Object.keys(modes))('%s mode', label => {
    const m = modes[label];

    it('a shift-click holds the note after the mouse is released', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.mouseDown(firstKey(container), { shiftKey: true });
      m.on();
      fireEvent.mouseUp(firstKey(container), { shiftKey: true });
      expect(m.onCount()).toBe(1);
      expect(m.offCount()).toBe(0);
      expect(firstKey(container).getAttribute('fill')).toBe('#e19758');
    });

    it('the next click on the held key releases it', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.mouseDown(firstKey(container), { shiftKey: true });
      fireEvent.mouseUp(firstKey(container));
      fireEvent.mouseDown(firstKey(container));
      expect(m.offCount()).toBe(1);
      fireEvent.mouseUp(firstKey(container));
      expect(m.offCount()).toBe(1);
      expect(m.onCount()).toBe(1);
      expect(firstKey(container).getAttribute('fill')).not.toBe('#e19758');
    });

    const enabled = el => el.getAttribute('aria-pressed') === 'true';

    it('the sustain pedal shows enabled with held notes and clicking it releases them all', () => {
      const { container, getByLabelText, getByRole, queryByRole } = setup();
      fireEvent.click(getByLabelText(label));
      expect(queryByRole('button', { name: 'Release' })).toBeNull();
      const pedal = getByLabelText('Sustain');
      expect(enabled(pedal)).toBe(false);
      const keys = container.querySelectorAll('svg rect');
      fireEvent.mouseDown(keys[0], { shiftKey: true });
      fireEvent.mouseUp(keys[0]);
      fireEvent.mouseDown(keys[1], { shiftKey: true });
      fireEvent.mouseUp(keys[1]);
      expect(enabled(pedal)).toBe(true);
      expect(m.offCount()).toBe(0);
      fireEvent.click(pedal);
      expect(m.offCount()).toBe(2);
      expect(enabled(pedal)).toBe(false);
      expect(keys[0].getAttribute('fill')).not.toBe('#e19758');
    });

    it('the sustain pedal, clicked when not enabled, sustains every note until it is clicked again', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      const pedal = getByLabelText('Sustain');
      const keys = container.querySelectorAll('svg rect');
      fireEvent.click(pedal);
      expect(enabled(pedal)).toBe(true);
      fireEvent.mouseDown(keys[0]);
      fireEvent.mouseUp(keys[0]);
      fireEvent.mouseDown(keys[1]);
      fireEvent.mouseUp(keys[1]);
      expect(m.onCount()).toBe(2);
      expect(m.offCount()).toBe(0);
      expect(keys[0].getAttribute('fill')).toBe('#e19758');
      fireEvent.click(pedal);
      expect(m.offCount()).toBe(2);
      expect(enabled(pedal)).toBe(false);
      // sustain is off again: a plain click ends with the mouse button
      fireEvent.mouseDown(keys[0]);
      fireEvent.mouseUp(keys[0]);
      expect(m.offCount()).toBe(3);
    });

    it('the sustain pedal enabled with nothing played releases when clicked again', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      const pedal = getByLabelText('Sustain');
      fireEvent.click(pedal);
      fireEvent.click(pedal);
      expect(enabled(pedal)).toBe(false);
      expect(m.onCount()).toBe(0);
      expect(m.offCount()).toBe(0);
    });

    it('the sustain pedal sustains computer-key notes, including one sounding when it is clicked', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      const pedal = getByLabelText('Sustain');
      fireEvent.keyDown(document, { code: 'KeyA' });
      fireEvent.click(pedal);
      fireEvent.keyUp(document, { code: 'KeyA' });
      fireEvent.keyDown(document, { code: 'KeyS' });
      fireEvent.keyUp(document, { code: 'KeyS' });
      expect(m.onCount()).toBe(2);
      expect(m.offCount()).toBe(0);
      fireEvent.click(pedal);
      expect(m.offCount()).toBe(2);
    });
  });

  // the computer key A plays note 48 (the first octave shown is octave 0 at an unknown width)
  const m48 = {
    MIDI: {
      on: () => owl.sendNoteOn.mock.calls.filter(c => c[0] === 48).length,
      off: () => owl.sendNoteOff.mock.calls.filter(c => c[0] === 48).length,
    },
    Sine: { on: () => tone.noteOn.mock.calls.length, off: () => tone.noteOff.mock.calls.length },
    Saw: { on: () => tone.noteOn.mock.calls.length, off: () => tone.noteOff.mock.calls.length },
  };

  describe.each(Object.keys(m48))('%s mode computer keys', label => {
    const c = m48[label];
    const key = (type, init) => fireEvent[type](document, { code: 'KeyA', ...init });

    it('Shift and a note key holds the note after the key is let go', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      key('keyDown', { shiftKey: true });
      expect(c.on()).toBe(1);
      key('keyUp');
      expect(c.on()).toBe(1);
      expect(c.off()).toBe(0);
      expect(getByLabelText('Sustain').getAttribute('aria-pressed')).toBe('true');
    });

    it('the next press of the key releases the held note, and nothing else is played', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      key('keyDown', { shiftKey: true });
      key('keyUp');
      key('keyDown');
      expect(c.off()).toBe(1);
      key('keyDown', { repeat: true });
      key('keyUp');
      expect(c.on()).toBe(1);
      expect(c.off()).toBe(1);
    });

    it('a key without Shift plays the note only while it is down', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      key('keyDown');
      expect(c.on()).toBe(1);
      expect(c.off()).toBe(0);
      key('keyUp');
      expect(c.off()).toBe(1);
    });

    it('Shift pressed while the key is down holds it', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      key('keyDown');
      key('keyDown', { shiftKey: true, repeat: true });
      key('keyUp');
      expect(c.on()).toBe(1);
      expect(c.off()).toBe(0);
    });
  });

  it('a plain click is not held', () => {
    const { container } = setup();
    fireEvent.mouseDown(firstKey(container));
    fireEvent.mouseUp(firstKey(container));
    expect(owl.sendNoteOff).toHaveBeenCalledWith(24, 100);
  });

  it('sends the held MIDI note off to the patch and the device on release', () => {
    const { container, getByLabelText } = setup();
    fireEvent.mouseDown(firstKey(container), { shiftKey: true });
    fireEvent.mouseUp(firstKey(container));
    fireEvent.click(getByLabelText('Sustain'));
    expect(owl.sendNoteOff).toHaveBeenCalledWith(24, 100);
    expect(processMidi).toHaveBeenCalledWith(0x80, 24, 100);
  });
});

describe('MidiKeyboard octaves by width', () => {
  let width, processMidi;

  const setup = () => {
    const store = configureStore([])({
      owlState: { isConnected: true },
      webAudioPatch: { instance: { processMidi } },
    });
    return render(<Provider store={store}><MidiKeyboard /></Provider>);
  };

  const octaveCount = container => container.querySelectorAll('svg g[id^="octave-"]').length;
  const resize = w => act(() => {
    width = w;
    window.dispatchEvent(new Event('resize'));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
    width = 0;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function(){
      return this.classList.contains('midi-keyboard-keys') ? width : 0;
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([[360, 2], [800, 4], [1400, 7]])('shows the octaves that fit a %ipx container: %i', (w, count) => {
    width = w;
    const { container } = setup();
    expect(octaveCount(container)).toBe(count);
    expect(container.querySelector('svg').getAttribute('viewBox')).toBe(`0 0 ${560 * count} 400`);
  });

  it('changes the octave count when the window is resized', () => {
    width = 1000;
    const { container } = setup();
    expect(octaveCount(container)).toBe(5);
    resize(360);
    expect(octaveCount(container)).toBe(2);
    resize(1400);
    expect(octaveCount(container)).toBe(7);
    resize(800);
    expect(octaveCount(container)).toBe(4);
  });

  it('keeps five octaves when the width is unknown', () => {
    const { container } = setup();
    expect(octaveCount(container)).toBe(5);
  });

  it('keeps the computer keys on screen at every width and octave shift', () => {
    for(const w of [360, 800, 1000, 1400]){
      const count = octavesForWidth(w);
      const [lo, hi] = shiftRange(count);
      for(let shift = lo; shift <= hi; shift++){
        const first = firstOctave(count, shift);
        // the keys A..L play notes 48..62 (+12 per shift); their octaves are 2+shift and 3+shift
        expect(first).toBeLessThanOrEqual(2 + shift);
        expect(first + count - 1).toBeGreaterThanOrEqual(3 + shift);
        expect(first + count).toBeLessThanOrEqual(8);
      }
    }
  });

  // Every setting shows other keys, and the indicator names the lowest of them.
  it.each([[360, ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']], [800, ['C1', 'C2', 'C3', 'C4', 'C5']], [1400, ['C1', 'C2']]])(
    'at %ipx the octave setting runs through the lowest keys %j', (w, names) => {
      width = w;
      const { container, getByLabelText } = setup();
      const down = getByLabelText('Octave down');
      const up = getByLabelText('Octave up');
      while(!down.disabled){ fireEvent.click(down); }
      const seen = [];
      for(;;){
        const lowest = container.querySelector('svg g[id^="octave-"]').id.replace('octave-', '');
        const label = container.querySelector('.midi-keyboard-transpose-value').textContent;
        expect(label).toBe(noteName(24 + 12 * Number(lowest)));
        seen.push(label);
        if(up.disabled) break;
        fireEvent.click(up);
      }
      expect(seen).toEqual(names);
    });

  it('keeps the shift in range when the keyboard gets wider', () => {
    width = 360;
    const { container, getByLabelText } = setup();
    for(let i = 0; i < 4; i++){ fireEvent.click(getByLabelText('Octave up')); }
    expect(container.querySelector('.midi-keyboard-transpose-value').textContent).toBe('C7');
    resize(1400);
    expect(container.querySelector('.midi-keyboard-transpose-value').textContent).toBe('C2');
    expect(getByLabelText('Octave up').disabled).toBe(true);
    fireEvent.keyDown(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenCalledWith(0x90, 60, 100);
  });

  it('plays the shifted note on the visible keyboard at a phone width', () => {
    width = 360;
    const { container } = setup();
    // two octaves from octave 2: the first key is C of octave 2 = note 48, which the A key plays
    expect(container.querySelector('svg g[id="octave-2"]')).not.toBeNull();
    fireEvent.keyDown(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenCalledWith(0x90, 48, 100);
    fireEvent.keyUp(document, { code: 'KeyA' });
    fireEvent.keyUp(document, { code: 'KeyX' });
    fireEvent.keyDown(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenCalledWith(0x90, 60, 100);
    expect(container.querySelector('svg g[id="octave-3"]')).not.toBeNull();
  });
});

describe('MidiKeyboard octave transpose', () => {
  let processMidi;

  const setup = () => {
    const store = configureStore([])({
      owlState: { isConnected: true },
      webAudioPatch: { instance: { processMidi } },
    });
    return render(<Provider store={store}><MidiKeyboard /></Provider>);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
  });

  const shown = container => container.querySelector('.midi-keyboard-transpose-value').textContent;

  it('sits above the wheels, down on the left and up on the right', () => {
    const { container, getByLabelText, queryByText } = setup();
    const controls = container.querySelector('.midi-keyboard-controls');
    const transpose = container.querySelector('.midi-keyboard-transpose');
    const wheels = controls.querySelectorAll('.midi-keyboard-wheel');
    expect(wheels.length).toBe(2);
    expect(controls.firstElementChild).toBe(transpose);
    const down = getByLabelText('Octave down');
    const up = getByLabelText('Octave up');
    expect(down.compareDocumentPosition(up) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(transpose.contains(down) && transpose.contains(up)).toBe(true);
    expect(transpose.compareDocumentPosition(wheels[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queryByText(/octave shift/i)).toBeNull();
  });

  // Five octaves (the width is unknown here): C1 to B5 at shift 0, and three steps up to C4 to B8.
  it('moves the shown range by octaves as far as it goes', () => {
    const { container, getByLabelText } = setup();
    const down = getByLabelText('Octave down');
    const up = getByLabelText('Octave up');
    expect(shown(container)).toBe('C1');
    expect(down.disabled).toBe(true);
    for(let i = 0; i < 5; i++){ fireEvent.click(up); }
    expect(shown(container)).toBe('C4');
    expect(up.disabled).toBe(true);
    for(let i = 0; i < 8; i++){ fireEvent.click(down); }
    expect(shown(container)).toBe('C1');
    expect(down.disabled).toBe(true);
    expect(up.disabled).toBe(false);
  });

  it('plays the computer keys and the shown keys in the transposed octave', () => {
    const { container, getByLabelText } = setup();
    fireEvent.keyDown(document, { code: 'KeyA' });
    fireEvent.keyUp(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenLastCalledWith(0x80, 48, 100);
    fireEvent.click(getByLabelText('Octave up'));
    fireEvent.keyDown(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenLastCalledWith(0x90, 60, 100);
    fireEvent.keyUp(document, { code: 'KeyA' });
    expect(shown(container)).toBe('C2');
    fireEvent.click(getByLabelText('Octave down'));
    fireEvent.keyDown(document, { code: 'KeyA' });
    expect(processMidi).toHaveBeenLastCalledWith(0x90, 48, 100);
    fireEvent.keyUp(document, { code: 'KeyA' });
    expect(shown(container)).toBe('C1');
  });

  it('keeps the Z and X keys as shortcuts for the same control', () => {
    const { container } = setup();
    fireEvent.keyUp(document, { code: 'KeyX' });
    fireEvent.keyUp(document, { code: 'KeyX' });
    expect(shown(container)).toBe('C3');
    fireEvent.keyUp(document, { code: 'KeyZ' });
    expect(shown(container)).toBe('C2');
  });

  it('names the lowest key shown', () => {
    expect([0, 1, 2, 3].map(shift => lowestKeyName(5, shift))).toEqual(['C1', 'C2', 'C3', 'C4']);
    expect([-2, 0, 4].map(shift => lowestKeyName(2, shift))).toEqual(['C1', 'C3', 'C7']);
    expect([0, 1].map(shift => lowestKeyName(7, shift))).toEqual(['C1', 'C2']);
  });

  it('names notes in the usual way: middle C is C4 and note 69 is A4', () => {
    expect([0, 12, 48, 57, 60, 69, 70, 127].map(noteName)).toEqual(['C-1', 'C0', 'C3', 'A3', 'C4', 'A4', 'A#4', 'G9']);
  });
});

// Sine and Saw bend and transpose their own tone, and held keys follow an octave shift.
describe('MidiKeyboard Sine and Saw pitch bend, octave shift and held keys', () => {
  let processMidi, tone, createTone;

  const setup = () => {
    const instance = { processMidi, audioContext: { ctx: 1 }, inputTarget: { node: 1 } };
    const store = configureStore([])({
      owlState: { isConnected: true },
      webAudioPatch: { instance },
    });
    return render(<Provider store={store}><MidiKeyboard createTone={createTone} /></Provider>);
  };

  const keys = container => Array.from(container.querySelectorAll('svg rect'));
  // the key carrying a note: octave group `octave-N` holds notes 24 + 12N upwards, white keys first
  const keyFor = (container, note) => {
    const octave = Math.floor((note - 24) / 12);
    const g = container.querySelector(`#octave-${octave}`);
    if(!g) return null;
    const white = [0, 2, 4, 5, 7, 9, 11];
    const black = [1, 3, 6, 8, 10];
    const pc = note % 12;
    const rects = g.querySelectorAll('rect');
    return white.indexOf(pc) > -1 ? rects[white.indexOf(pc)] : rects[7 + black.indexOf(pc)];
  };
  const painted = rect => !!rect && rect.getAttribute('fill') === '#e19758';
  const paintedNotes = container => {
    const out = [];
    for(let n = 0; n < 128; n++){ if(painted(keyFor(container, n))) out.push(n); }
    return out;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    processMidi = vi.fn();
    tone = { noteOn: vi.fn(), noteOff: vi.fn(), allOff: vi.fn(), setPitchBend: vi.fn(), waveform: 'sine' };
    createTone = vi.fn((ctx, target, waveform) => { tone.waveform = waveform; return tone; });
  });

  describe.each([['Sine', 'sine'], ['Saw', 'sawtooth']])('%s mode', (label, waveform) => {
    it('the pitch bend wheel bends the tone and springs back to centre', () => {
      const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => (
        { top: 100, bottom: 200, height: 100, left: 0, right: 30, width: 30, x: 0, y: 100 }
      ));
      const { container, getByLabelText, getByRole } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.mouseDown(keys(container)[0]);
      expect(createTone).toHaveBeenCalledWith(expect.anything(), expect.anything(), waveform);
      const bend = getByRole('slider', { name: 'Pitch bend' });
      fireEvent.pointerDown(bend, { clientY: 200, pointerId: 1 });
      fireEvent.pointerMove(bend, { clientY: 100, pointerId: 1 });
      expect(tone.setPitchBend).toHaveBeenLastCalledWith(16383);
      fireEvent.pointerUp(bend, { pointerId: 1 });
      expect(tone.setPitchBend).toHaveBeenLastCalledWith(8192);
      expect(processMidi).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('a bend already applied carries to a tone created afterwards', () => {
      const { container, getByLabelText, getByRole } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.keyDown(getByRole('slider', { name: 'Pitch bend' }), { key: 'ArrowUp' });
      fireEvent.mouseDown(keys(container)[0]);
      expect(tone.setPitchBend).toHaveBeenCalledWith(expect.any(Number));
    });

    it('the octave shift changes the octave of the tones played', () => {
      const { getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.keyDown(document, { code: 'KeyA' });
      fireEvent.keyUp(document, { code: 'KeyA' });
      expect(tone.noteOn).toHaveBeenLastCalledWith(48);
      fireEvent.click(getByLabelText('Octave up'));
      fireEvent.keyDown(document, { code: 'KeyA' });
      fireEvent.keyUp(document, { code: 'KeyA' });
      expect(tone.noteOn).toHaveBeenLastCalledWith(60);
      fireEvent.click(getByLabelText('Octave up'));
      fireEvent.keyDown(document, { code: 'KeyA' });
      fireEvent.keyUp(document, { code: 'KeyA' });
      expect(tone.noteOn).toHaveBeenLastCalledWith(72);
    });
  });

  describe.each(['MIDI', 'Sine', 'Saw'])('%s mode held keys', label => {
    const noteOnCalls = () => (label === 'MIDI'
      ? owl.sendNoteOn.mock.calls.map(c => c[0])
      : tone.noteOn.mock.calls.map(c => c[0]));
    const noteOffCalls = () => (label === 'MIDI'
      ? owl.sendNoteOff.mock.calls.map(c => c[0])
      : tone.noteOff.mock.calls.map(c => c[0]));

    it('a shift-click held key moves to the key that carries the note after an octave shift', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      const note = 24 + 12 * 3;
      fireEvent.mouseDown(keyFor(container, note), { shiftKey: true });
      fireEvent.mouseUp(keyFor(container, note));
      expect(paintedNotes(container)).toEqual([note]);
      fireEvent.click(getByLabelText('Octave up'));
      expect(paintedNotes(container)).toEqual([note + 12]);
      expect(noteOffCalls()).toContain(note);
      expect(noteOnCalls()).toContain(note + 12);
      fireEvent.click(getByLabelText('Octave up'));
      expect(paintedNotes(container)).toEqual([note + 24]);
      fireEvent.click(getByLabelText('Octave down'));
      fireEvent.click(getByLabelText('Octave down'));
      expect(paintedNotes(container)).toEqual([note]);
    });

    it('a note held with shift plus a computer key moves with the shift', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.keyDown(document, { code: 'KeyA', shiftKey: true });
      fireEvent.keyUp(document, { code: 'KeyA' });
      expect(paintedNotes(container)).toEqual([48]);
      fireEvent.click(getByLabelText('Octave up'));
      expect(paintedNotes(container)).toEqual([60]);
    });

    it('notes held by the sustain pedal move with the shift, and release from the new key', () => {
      const { container, getByLabelText } = setup();
      fireEvent.click(getByLabelText(label));
      fireEvent.click(getByLabelText('Sustain'));
      fireEvent.keyDown(document, { code: 'KeyA' });
      fireEvent.keyUp(document, { code: 'KeyA' });
      expect(paintedNotes(container)).toEqual([48]);
      fireEvent.click(getByLabelText('Octave up'));
      expect(paintedNotes(container)).toEqual([60]);
      fireEvent.click(getByLabelText('Sustain'));
      expect(paintedNotes(container)).toEqual([]);
      expect(noteOffCalls()).toContain(60);
    });
  });
});
