import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore, combineReducers, applyMiddleware } from 'redux';
import { thunk } from 'redux-thunk';

const h = vi.hoisted(() => ({ sent: [] }));

vi.mock('actions', () => ({
  setDeviceSetting: (name, value) => () => { h.sent.push(['setting', name, value]); return Promise.resolve(); },
  setDeviceMidiChannel: (direction, channel) => () => { h.sent.push(['channel', direction, channel]); return Promise.resolve(); },
  storeDeviceSettings: () => () => { h.sent.push(['store']); return Promise.resolve(); },
  resetDeviceSettings: () => () => { h.sent.push(['reset']); return Promise.resolve(); }
}));
vi.mock('../../../lib/owlCmd', () => ({ requestDeviceSettings: vi.fn() }));

import DeviceSettings from './DeviceSettings';
import owlState from 'reducers/owlState';
import * as owl from '../../../lib/owlCmd';

let store;
const mount = (firmware, settings = {}) => {
  store = createStore(combineReducers({ owlState }), applyMiddleware(thunk));
  store.dispatch({ type: 'RECEIVE_CONNECTION_FROM_OWL', isConnected: true, connectionId: 'a', connectionName: 'OWL-MIDI-1' });
  if (firmware) store.dispatch({ type: 'OWL_FIRMWARE_VERSION_RECEIVED', firmWare: firmware });
  Object.entries(settings).forEach(([name, value]) => store.dispatch({ type: 'DEVICE_SETTING_RECEIVED', name, value }));
  return render(<Provider store={store}><DeviceSettings /></Provider>).container;
};
const rows = c => [...c.querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.textContent));
const row = (c, label) => [...c.querySelectorAll('tr')].find(tr => tr.firstChild.textContent === label);
const click = (el, text) => fireEvent.click([...el.querySelectorAll('button')].find(b => b.textContent === text));

beforeEach(() => { h.sent = []; window.confirm = () => true; });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Device settings', () => {
  it('asks the device for its settings when it opens', () => {
    mount('Genius v22.6.0');
    expect(owl.requestDeviceSettings).toHaveBeenCalledTimes(1);
  });

  it('shows what the device reported, read-only, and a dash for what it has not', () => {
    const c = mount('Genius v22.6.0', { FS: 48000, BD: 24, BS: 64, BL: 1, PC: 0, IO: -2048 });
    const values = Object.fromEntries(rows(c).map(r => [r[0], r[1]]));
    values['Block size'] = row(c, 'Block size').querySelector('.device-value').textContent;
    expect(values['Sample rate']).toBe('48000 Hz');
    expect(values['Bit depth']).toBe('24 bits');
    expect(values['Block size']).toBe('64 samples');
    expect(values['Bootloader lock']).toBe('On');
    expect(values['Program change button']).toBe('Off');
    expect(values['CV input offset']).toBe('-2048');
    expect(values['Data format']).toBe('–');
    // the reported values have no control
    expect(row(c, 'Sample rate').querySelector('input, select, button')).toBeNull();
    expect(row(c, 'Bootloader lock').querySelector('input, select, button')).toBeNull();
  });

  it('shows no value for a setting the device cannot report, and says so', () => {
    const c = mount('Genius v22.6.0', { FS: 48000 });
    ['Output gain', 'MIDI input channel', 'MIDI output channel', 'Input high-pass filter'].forEach(label => {
      const cells = [...row(c, label).children];
      expect(cells[1].textContent).toMatch(/does not report/);
      expect(cells[1].querySelector('.device-value')).toBeNull();
    });
    expect(c.querySelector('select').value).toBe('');
    expect(c.querySelector('input[type=number]').value).toBe('');
  });

  it('offers a Genius bypass, output gain and high-pass, and no input gain', () => {
    const c = mount('Genius v22.6.0', { BY: 0, SW: 1 });
    expect(row(c, 'Codec bypass')).toBeTruthy();
    expect(row(c, 'Output gain')).toBeTruthy();
    expect(row(c, 'Input high-pass filter')).toBeTruthy();
    expect(row(c, 'Input gain')).toBeUndefined();
  });

  it('offers a Xibeca input and output gain, and no bypass', () => {
    const c = mount('Xibeca v22', { BY: 0 });
    expect(row(c, 'Input gain')).toBeTruthy();
    expect(row(c, 'Output gain')).toBeTruthy();
    expect(row(c, 'Codec bypass')).toBeUndefined();
    expect(row(c, 'Input gain').querySelector('input').min).toBe('-128');
  });

  it('offers an OWL Modular every codec setting', () => {
    const c = mount('OWL Modular v21.2');
    ['Codec bypass', 'Codec left/right swap', 'Input gain', 'Output gain', 'Input high-pass filter'].forEach(l => expect(row(c, l)).toBeTruthy());
  });

  it('offers nothing for a codec before the firmware is known, and nothing on a device with none', () => {
    expect(mount(null).textContent).toMatch(/Waiting for the device to report which codec/);
    cleanup();
    expect(mount('Mussol v22').textContent).toMatch(/no codec settings/);
  });

  it('switches bypass to the opposite of what the device reported', () => {
    const c = mount('Genius v22.6.0', { BY: 0, SW: 1 });
    click(row(c, 'Codec bypass'), 'Switch on');
    click(row(c, 'Codec left/right swap'), 'Switch off');
    expect(h.sent).toEqual([['setting', 'BY', 1], ['setting', 'SW', 0]]);
  });

  it('cannot switch bypass before the device has reported it', () => {
    const c = mount('Genius v22.6.0');
    expect([...row(c, 'Codec bypass').querySelectorAll('button')].every(b => b.disabled)).toBe(true);
  });

  it('sets a gain and the high-pass filter, and says what was sent without showing it as a reading', () => {
    const c = mount('Genius v22.6.0');
    const gain = row(c, 'Output gain');
    expect(gain.querySelector('button').disabled).toBe(true);
    fireEvent.change(gain.querySelector('input'), { target: { value: '90' } });
    click(gain, 'Set');
    click(row(c, 'Input high-pass filter'), 'Enable');
    expect(h.sent).toEqual([['setting', 'OG', 90], ['setting', 'HP', 1]]);
    expect(c.querySelector('[role=status]').textContent).toBe('Sent to the device: high-pass filter on.');
    expect(row(c, 'Output gain').querySelector('.device-value')).toBeNull();
  });

  it('sets the MIDI channels', () => {
    const c = mount('Genius v22.6.0');
    const input = row(c, 'MIDI input channel');
    expect([...input.querySelectorAll('option')].map(o => o.textContent).slice(0, 3)).toEqual(['Choose', 'Omni', 'Channel 1']);
    fireEvent.change(input.querySelector('select'), { target: { value: '4' } });
    click(input, 'Set');
    const output = row(c, 'MIDI output channel');
    fireEvent.change(output.querySelector('select'), { target: { value: '-1' } });
    click(output, 'Set');
    expect(h.sent).toEqual([['channel', 'input', 4], ['channel', 'output', -1]]);
  });

  it('stores and resets the settings after a confirmation, and not when it is refused', () => {
    const c = mount('Genius v22.6.0');
    window.confirm = () => false;
    click(row(c, 'Store settings'), 'Store');
    click(row(c, 'Reset settings'), 'Reset');
    expect(h.sent).toEqual([]);
    window.confirm = () => true;
    click(row(c, 'Store settings'), 'Store');
    click(row(c, 'Reset settings'), 'Reset');
    expect(h.sent).toEqual([['store'], ['reset']]);
  });

  it('asks again for the settings of another device that becomes the target', () => {
    mount('Genius v22.6.0');
    act(() => { store.dispatch({ type: 'RECEIVE_CONNECTION_FROM_OWL', isConnected: true, connectionId: 'b', connectionName: 'OWL-MIDI-2' }); });
    expect(owl.requestDeviceSettings).toHaveBeenCalledTimes(2);
  });

  describe('block size', () => {
    it('shows the block size and sample rate, offers a change, and lists the latency of each size', () => {
      const c = mount('Genius v22.6.0', { FS: 48000, BS: 64 });
      expect(row(c, 'Block size').textContent).toMatch(/64 samples/);
      expect(row(c, 'Sample rate').textContent).toMatch(/48000 Hz/);
      expect(row(c, 'Block size').querySelector('select')).toBeTruthy();
      expect(row(c, '64 samples (current)').lastChild.textContent).toBe('1.33 ms');
      expect(row(c, '512 samples').lastChild.textContent).toBe('10.7 ms');
      expect(c.textContent).toMatch(/One block of output/);
    });

    it('sends the chosen block size', () => {
      const c = mount('Genius v22.6.0', { FS: 48000, BS: 64 });
      fireEvent.change(row(c, 'Block size').querySelector('select'), { target: { value: '128' } });
      click(row(c, 'Block size'), 'Set');
      expect(h.sent).toEqual([['setting', 'BS', 128]]);
    });

    it('offers no control and no latency for firmware that reports no block size', () => {
      const c = mount('Genius v20.0.0', { FS: 48000 });
      expect(row(c, 'Block size').textContent).toMatch(/–/);
      expect(row(c, 'Block size').querySelector('select, button, input')).toBeNull();
      expect(c.textContent).not.toMatch(/Latency/);
    });
  });
});
