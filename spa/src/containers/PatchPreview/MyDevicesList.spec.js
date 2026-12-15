import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import MyDevicesList from './MyDevicesList';
import { recordDevice, fetchDevices, deleteDevice } from 'actions/userDevices';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const devices = [
  { id: 'a', name: 'OWL-MIDI-1', firmware: 'v21' },
  { id: 'b', name: 'OWL-MIDI-2' }
];
const rows = c => [...c.querySelectorAll('.my-device')].map(li => [
  li.querySelector('.my-device-name').textContent,
  li.querySelector('.my-device-connect').textContent,
  li.querySelector('.my-device-connect').disabled
]);

describe('MyDevicesList', () => {
  it('shows nothing without devices', () => {
    const { container } = render(<MyDevicesList devices={[]} detectedNames={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('lists the devices, with Connect disabled for the ones not detected', () => {
    const { container } = render(<MyDevicesList devices={devices} detectedNames={['OWL-MIDI-2']} />);
    expect(rows(container)).toEqual([
      ['OWL-MIDI-1', 'Connect', true],
      ['OWL-MIDI-2', 'Connect', false]
    ]);
    expect(container.textContent).toContain('(not detected)');
  });

  it('calls onConnect with the device when Connect is clicked', () => {
    const onConnect = vi.fn();
    const { container } = render(<MyDevicesList devices={devices} detectedNames={['OWL-MIDI-2']} onConnect={onConnect} />);
    container.querySelectorAll('.my-device-connect').forEach(b => fireEvent.click(b));
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect.mock.calls[0][0].id).toBe('b');
  });

  it('shows the connected device as Connected and disabled', () => {
    const { container } = render(<MyDevicesList devices={devices} detectedNames={['OWL-MIDI-1']} connectedNames={['OWL-MIDI-1']} />);
    expect(rows(container)[0]).toEqual(['OWL-MIDI-1', 'Connected', true]);
  });

  it('forgets a device', () => {
    const onForget = vi.fn();
    const { container } = render(<MyDevicesList devices={devices} detectedNames={[]} onForget={onForget} />);
    fireEvent.click(container.querySelector('.my-device-forget'));
    expect(onForget.mock.calls[0][0].id).toBe('a');
  });
});

describe('device actions', () => {
  const answer = (status, json) => vi.fn(() => Promise.resolve({ status, json: () => Promise.resolve(json) }));

  it('POSTs the port name, and the UID and firmware when known', async () => {
    const fetch = answer(201, { success: true, result: { id: 'a' } });
    vi.stubGlobal('fetch', fetch);
    const r = await recordDevice({ name: 'OWL-MIDI', uid: 'u1', firmware: undefined });
    const [url, options] = fetch.mock.calls[0];
    expect(url).toMatch(/\/me\/devices$/);
    expect(options.method).toBe('POST');
    expect(options.headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(JSON.parse(options.body)).toEqual({ name: 'OWL-MIDI', uid: 'u1' });
    expect(r.ok).toBe(true);
  });

  it('lists, deletes and reports failures without throwing', async () => {
    vi.stubGlobal('fetch', answer(200, { success: true, result: [{ id: 'a' }] }));
    expect(await fetchDevices()).toEqual({ ok: true, devices: [{ id: 'a' }] });
    const fetch = answer(404, { success: false, message: 'Device not found.' });
    vi.stubGlobal('fetch', fetch);
    expect(await deleteDevice('x')).toEqual({ ok: false, message: 'Device not found.' });
    expect(fetch.mock.calls[0][1].method).toBe('DELETE');
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('down'))));
    expect((await fetchDevices()).ok).toBe(false);
  });
});
