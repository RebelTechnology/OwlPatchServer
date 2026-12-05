import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import configureStore from 'redux-mock-store';
import { Provider } from 'react-redux';
import * as owl from 'lib/owlCmd';
import MidiKeyboard from './MidiKeyboard';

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

  it('sends 14-bit pitch bend to the emulator and the device', () => {
    const { getByLabelText } = setup();
    fireEvent.change(getByLabelText('Pitch bend'), { target: { value: '12345' } });
    // 12345 = 0x3039: LSB 0x39, MSB 0x60
    expect(processMidi).toHaveBeenCalledWith(0xE0, 0x39, 0x60);
    expect(owl.sendPitchBend).toHaveBeenCalledWith(12345);
  });

  it('springs pitch bend back to centre (8192) on release', () => {
    const { getByLabelText } = setup();
    const bend = getByLabelText('Pitch bend');
    fireEvent.change(bend, { target: { value: '16383' } });
    fireEvent.pointerUp(bend);
    expect(processMidi).toHaveBeenLastCalledWith(0xE0, 0x00, 0x40);
    expect(owl.sendPitchBend).toHaveBeenLastCalledWith(8192);
    expect(bend.value).toBe('8192');
  });

  it('sends modulation as CC1 to the emulator and the device', () => {
    const { getByLabelText } = setup();
    fireEvent.change(getByLabelText('Modulation'), { target: { value: '64' } });
    expect(processMidi).toHaveBeenCalledWith(0xB0, 1, 64);
    expect(owl.sendControlChange).toHaveBeenCalledWith(1, 64);
  });

  it('does not send to the device when none is connected', () => {
    const { getByLabelText } = setup(false);
    fireEvent.change(getByLabelText('Modulation'), { target: { value: '10' } });
    expect(processMidi).toHaveBeenCalledWith(0xB0, 1, 10);
    expect(owl.sendControlChange).not.toHaveBeenCalled();
  });

  it('collapses and expands the keyboard with its controls', () => {
    const { container, getByRole, queryByLabelText } = setup();
    expect(container.querySelector('svg')).not.toBeNull();
    expect(queryByLabelText('Pitch bend')).not.toBeNull();
    fireEvent.click(getByRole('button', { name: /keyboard/i }));
    expect(container.querySelector('svg')).toBeNull();
    expect(queryByLabelText('Pitch bend')).toBeNull();
    expect(queryByLabelText('Modulation')).toBeNull();
    fireEvent.click(getByRole('button', { name: /keyboard/i }));
    expect(container.querySelector('svg')).not.toBeNull();
    expect(queryByLabelText('Modulation')).not.toBeNull();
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

  it('releases held tones when the mode changes', () => {
    const { container, getByLabelText } = setup();
    fireEvent.click(getByLabelText('Sine'));
    fireEvent.mouseDown(firstKey(container));
    fireEvent.click(getByLabelText('MIDI'));
    expect(tone.allOff).toHaveBeenCalled();
  });
});
