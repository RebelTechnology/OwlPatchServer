// issue96: a MIDI controller reaches the emulated patch, the connected device and the Play tab keyboard.
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import configureStore from 'redux-mock-store';
import { Provider } from 'react-redux';
import { enableMidi, subscribeMidiInput } from './webMidiInput';
import MidiKeyboard from 'containers/MidiKeyboard/MidiKeyboard';

vi.mock('lib/owlCmd', () => ({
  sendNoteOn: vi.fn(), sendNoteOff: vi.fn(), sendPitchBend: vi.fn(), sendControlChange: vi.fn(),
}));

let controller, devicePort, access, instance, sendToDevice;
const stubInput = (id, name) => ({ id, name, state: 'connected', onmidimessage: null });
const send = (port, ...data) => act(() => { port.onmidimessage({ data: Uint8Array.from(data), target: port }); });

beforeEach(async () => {
  controller = stubInput('c1', 'Controller');
  devicePort = stubInput('d1', 'OWL-MIDI-1');
  access = { inputs: new Map([['c1', controller], ['d1', devicePort]]), outputs: new Map(), onstatechange: null };
  navigator.requestMIDIAccess = vi.fn(() => Promise.resolve(access));
  instance = { processMidi: vi.fn() };
  sendToDevice = vi.fn();
});
afterEach(() => { cleanup(); delete navigator.requestMIDIAccess; });

const enable = () => enableMidi(() => instance, { isDevicePort: p => p.id === 'd1', sendToDevice });

describe('enableMidi with a stubbed MIDI input', () => {
  it('sends notes, pitch bend and CC1 to the patch and the device', async () => {
    await enable();
    send(controller, 0x90, 60, 100);
    send(controller, 0x80, 60, 0);
    send(controller, 0xE0, 0x00, 0x40);
    send(controller, 0xB0, 1, 77);
    [[0x90, 60, 100], [0x80, 60, 0], [0xE0, 0, 0x40], [0xB0, 1, 77]].forEach(m => {
      expect(instance.processMidi).toHaveBeenCalledWith(...m);
      expect(sendToDevice).toHaveBeenCalledWith(...m);
    });
  });

  it('passes other CC to the device and the patch', async () => {
    await enable();
    send(controller, 0xB0, 74, 33);
    expect(sendToDevice).toHaveBeenCalledWith(0xB0, 74, 33);
    expect(instance.processMidi).toHaveBeenCalledWith(0xB0, 74, 33);
  });

  it('does not send realtime messages or program change to the device', async () => {
    await enable();
    send(controller, 0xF8);
    send(controller, 0xC0, 5);
    expect(sendToDevice).not.toHaveBeenCalled();
    expect(instance.processMidi).toHaveBeenCalledTimes(1);
  });

  it('does not read the device own port: no echo', async () => {
    const heard = vi.fn();
    const stop = subscribeMidiInput(heard);
    await enable();
    send(devicePort, 0x90, 60, 100);
    send(devicePort, 0xB0, 1, 10);
    expect(instance.processMidi).not.toHaveBeenCalled();
    expect(sendToDevice).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening on close', async () => {
    const midi = await enable();
    midi.close();
    expect(controller.onmidimessage).toBeNull();
  });
});

describe('the Play tab keyboard shows what the controller plays', () => {
  const mount = () => {
    const store = configureStore([])({ owlState: { isConnected: true }, webAudioPatch: { instance } });
    return render(<Provider store={store}><MidiKeyboard /></Provider>);
  };
  const fills = c => Array.from(c.container.querySelectorAll('rect')).filter(r => r.getAttribute('fill') === '#e19758').length;
  const wheel = (c, name) => c.getByRole('slider', { name }).getAttribute('aria-valuenow');

  it('shows pressed and released keys, and moves the wheels', async () => {
    const c = mount();
    await enable();
    expect(fills(c)).toBe(0);
    send(controller, 0x90, 60, 100);
    expect(fills(c)).toBe(1);
    send(controller, 0x90, 64, 90);
    expect(fills(c)).toBe(2);
    send(controller, 0x80, 60, 0);
    expect(fills(c)).toBe(1);
    send(controller, 0x90, 64, 0); // note on with velocity 0 is a note off
    expect(fills(c)).toBe(0);

    send(controller, 0xE0, 0x7F, 0x7F);
    expect(wheel(c, 'Pitch bend')).toBe('16383');
    send(controller, 0xB0, 1, 99);
    expect(wheel(c, 'Modulation')).toBe('99');
    send(controller, 0xB0, 74, 12);
    expect(wheel(c, 'Modulation')).toBe('99');
  });

  it('ignores the device own port', async () => {
    const c = mount();
    await enable();
    send(devicePort, 0x90, 60, 100);
    send(devicePort, 0xB0, 1, 99);
    expect(fills(c)).toBe(0);
    expect(wheel(c, 'Modulation')).toBe('0');
  });

  it('does not send the controller notes again from the keyboard', async () => {
    const owl = await import('lib/owlCmd');
    mount();
    await enable();
    send(controller, 0x90, 60, 100);
    expect(owl.sendNoteOn).not.toHaveBeenCalled();
    expect(instance.processMidi).toHaveBeenCalledTimes(1);
  });
});
