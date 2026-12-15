import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('actions', () => ({ connectToOwl: vi.fn() }));
vi.mock('actions/userDevices', () => ({
  fetchDevices: vi.fn(() => Promise.resolve({
    ok: true,
    devices: [{ id: 'a', name: 'OWL-MIDI-1' }, { id: 'b', name: 'OWL-MIDI-2' }]
  })),
  recordDevice: vi.fn(() => Promise.resolve({ ok: true, device: {} })),
  deleteDevice: vi.fn(() => Promise.resolve({ ok: true }))
}));
vi.mock('lib/midiPorts', () => ({
  watchMidiPortNames: onChange => { onChange(['OWL-MIDI-1', 'OWL-MIDI-2']); return () => {}; }
}));

import { MyDevices } from './MyDevices';
import { recordDevice } from 'actions/userDevices';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const owlState = connections => ({ connections, isRequesting: false });

describe('MyDevices', () => {
  it('Connect connects the port of that device, by name', async () => {
    const connectToOwl = vi.fn();
    const { container } = render(<MyDevices loggedIn owlState={owlState([])} connectToOwl={connectToOwl} />);
    await waitFor(() => expect(container.querySelectorAll('.my-device').length).toBe(2));
    fireEvent.click(container.querySelectorAll('.my-device-connect')[1]);
    expect(connectToOwl).toHaveBeenCalledWith('OWL-MIDI-2');
    fireEvent.click(container.querySelectorAll('.my-device-connect')[0]);
    expect(connectToOwl).toHaveBeenLastCalledWith('OWL-MIDI-1');
  });

  it('marks every connected device as Connected and records each with its own UID', async () => {
    const connections = [
      { id: 'i1', name: 'OWL-MIDI-1', uuid: 'u1', firmWareVersion: 'v1' },
      { id: 'i2', name: 'OWL-MIDI-2', uuid: 'u2', firmWareVersion: 'v2' }
    ];
    const { container } = render(<MyDevices loggedIn owlState={owlState(connections)} connectToOwl={vi.fn()} />);
    await waitFor(() => expect(container.querySelectorAll('.my-device').length).toBe(2));
    expect([...container.querySelectorAll('.my-device-connect')].map(b => b.textContent)).toEqual(['Connected', 'Connected']);
    await waitFor(() => expect(recordDevice).toHaveBeenCalledTimes(2));
    expect(recordDevice.mock.calls.map(c => c[0].uid).sort()).toEqual(['u1', 'u2']);
  });

  it('on the Play tab records the connected device and shows no list', async () => {
    const { fetchDevices } = await import('actions/userDevices');
    const connections = [{ id: 'i1', name: 'OWL-MIDI-1', uuid: 'u1', firmWareVersion: 'v1' }];
    const { container } = render(<MyDevices loggedIn listed={false} owlState={owlState(connections)} connectToOwl={vi.fn()} />);
    await waitFor(() => expect(recordDevice).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe('');
    expect(fetchDevices).not.toHaveBeenCalled();
  });

  it('shows nothing to an anonymous user', () => {
    const { container } = render(<MyDevices loggedIn={false} owlState={owlState([])} connectToOwl={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });
});
