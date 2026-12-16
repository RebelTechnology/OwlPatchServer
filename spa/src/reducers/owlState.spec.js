import { describe, it, expect } from 'vitest';
import owlState from './owlState';

const input = (id, name) => ({ id, name });
const connected = (state, id, name) => owlState(state, {
  type: 'RECEIVE_CONNECTION_FROM_OWL',
  isConnected: true,
  connectionId: id,
  connectionName: name,
  connectedMidiInputPort: input(id, name),
  connectedMidiOutputPort: input('o' + id, name),
  midiInputs: [],
  midiOutputs: []
});
const start = () => owlState(undefined, { type: '@@INIT' });

describe('owlState connections', () => {
  it('starts with no connections', () => {
    const s = start();
    expect(s.connections).toEqual([]);
    expect(s.isConnected).toBe(false);
    expect(s.targetId).toBe(null);
  });

  it('holds a connection per device, each with its port, and targets the newest', () => {
    let s = connected(start(), 'a', 'OWL-MIDI-1');
    s = connected(s, 'b', 'OWL-MIDI-2');
    expect(s.connections.map(c => [c.id, c.name])).toEqual([['a', 'OWL-MIDI-1'], ['b', 'OWL-MIDI-2']]);
    expect(s.connections[0].connectedMidiInputPort.id).toBe('a');
    expect(s.connections[1].connectedMidiOutputPort.id).toBe('ob');
    expect(s.targetId).toBe('b');
    expect(s.connectedMidiInputPort.id).toBe('b');
    expect(s.isConnected).toBe(true);
  });

  it('keeps what each device reported apart, and shows the target on the top level', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'OWL_FIRMWARE_VERSION_RECEIVED', firmWare: 'v1', connectionId: 'a' });
    s = owlState(s, { type: 'OWL_FIRMWARE_VERSION_RECEIVED', firmWare: 'v2', connectionId: 'b' });
    s = owlState(s, { type: 'DEVICE_PRESET_RECEIVED', slot: 1, name: 'One', size: '1 kB', connectionId: 'a' });
    expect(s.connections.map(c => c.firmWareVersion)).toEqual(['v1', 'v2']);
    expect(s.firmWareVersion).toBe('v2');
    expect(s.presets).toEqual([]);
    s = owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'a' });
    expect(s.targetId).toBe('a');
    expect(s.firmWareVersion).toBe('v1');
    expect(s.presets.map(p => p.name)).toEqual(['One']);
  });

  it('applies a reply without a connection id to the target', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'DEVICE_UUID_RECEIVED', uuid: 'u2' });
    expect(s.connections.map(c => c.uuid)).toEqual([null, 'u2']);
    expect(s.uuid).toBe('u2');
  });

  it('a device that connects again replaces its entry', () => {
    let s = connected(start(), 'a', 'OWL-MIDI-1');
    s = owlState(s, { type: 'DEVICE_UUID_RECEIVED', uuid: 'u1', connectionId: 'a' });
    s = connected(s, 'a', 'OWL-MIDI-1');
    expect(s.connections).toHaveLength(1);
    expect(s.uuid).toBe(null);
  });

  it('a failed connection keeps the devices that are connected', () => {
    let s = connected(start(), 'a', 'OWL-MIDI-1');
    s = owlState(s, { type: 'REQUEST_CONNECT_TO_OWL' });
    expect(s.isConnected).toBe(true);
    s = owlState(s, { type: 'RECEIVE_CONNECTION_FROM_OWL', isConnected: false });
    expect(s.isRequesting).toBe(false);
    expect(s.isConnected).toBe(true);
    expect(s.connections).toHaveLength(1);
  });

  it('removes a lost device and falls back to the other', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'OWL_FIRMWARE_VERSION_RECEIVED', firmWare: 'v1', connectionId: 'a' });
    s = owlState(s, { type: 'OWL_CONNECTION_LOST', connectionId: 'b', targetId: 'a' });
    expect(s.connections.map(c => c.id)).toEqual(['a']);
    expect(s.targetId).toBe('a');
    expect(s.firmWareVersion).toBe('v1');
    s = owlState(s, { type: 'OWL_CONNECTION_LOST', connectionId: 'a', targetId: null });
    expect(s.isConnected).toBe(false);
    expect(s.connections).toEqual([]);
    expect(s.firmWareVersion).toBe(null);
  });

  it('ignores an unknown target', () => {
    const s = connected(start(), 'a', 'OWL-MIDI-1');
    expect(owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'zz' })).toBe(s);
  });
});

describe('owlState platform', () => {
  it('keeps the platform the user chose for the target device only', () => {
    let s = connected(start(), 'a', 'OWL-MIDI-1');
    s = owlState(s, { type: 'SET_DEVICE_PLATFORM', platform: 'OWL3' });
    expect(s.platform).toBe('OWL3');
    s = connected(s, 'b', 'OWL-MIDI-2');
    expect(s.platform).toBe(null);
    s = owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'a' });
    expect(s.platform).toBe('OWL3');
  });
});

describe('owlState usage', () => {
  it('keeps the CPU and memory of the status message per device, for the target', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'OWL_PATCH_STATUS_RECEIVED', connectionId: 'a', status: [], usage: { cpu: 38, mem: 12345 } });
    expect(s.usage).toBe(null); // the target is b
    s = owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'a' });
    expect(s.usage).toEqual({ cpu: 38, mem: 12345 });
    s = owlState(s, { type: 'OWL_PATCH_STATUS_RECEIVED', connectionId: 'a', status: ['STATUS', 'x'], usage: null });
    expect(s.usage).toBe(null);
  });
});

describe('owlState no reply', () => {
  it('marks a device that answers on no MIDI channel, until it answers', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'OWL_NO_REPLY', connectionId: 'a' });
    expect(s.noReply).toBe(false); // the target is b
    s = owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'a' });
    expect(s.noReply).toBe(true);
    s = owlState(s, { type: 'OWL_FIRMWARE_VERSION_RECEIVED', connectionId: 'a', firmWare: 'v1' });
    expect(s.noReply).toBe(false);
  });
});

describe('owlState tried', () => {
  it('records the patch and the device of the last Load or Store', () => {
    let s = owlState(undefined, { type: 'RECEIVE_CONNECTION_FROM_OWL', isConnected: true, connectionId: 'a', connectionName: 'OWL-A' });
    expect([s.triedPatchId, s.triedTargetId]).toEqual([null, null]);
    s = owlState(s, { type: 'BEGIN_LOAD_PATCH_ON_TO_OWL', patchId: 'p1' });
    expect([s.triedPatchId, s.triedTargetId]).toEqual(['p1', 'a']);
    s = owlState(s, { type: 'STORE_PATCH_ON_DEVICE_REQUEST', patchId: 'p2' });
    expect([s.triedPatchId, s.triedTargetId]).toEqual(['p2', 'a']);
  });
});

describe('owlState settings', () => {
  it('collects what each device reported, apart per device', () => {
    let s = connected(connected(start(), 'a', 'OWL-MIDI-1'), 'b', 'OWL-MIDI-2');
    s = owlState(s, { type: 'DEVICE_SETTING_RECEIVED', name: 'FS', value: 48000, connectionId: 'a' });
    s = owlState(s, { type: 'DEVICE_SETTING_RECEIVED', name: 'FS', value: 96000, connectionId: 'b' });
    s = owlState(s, { type: 'DEVICE_SETTING_RECEIVED', name: 'BS', value: 64, connectionId: 'b' });
    expect(s.settings).toEqual({ FS: 96000, BS: 64 });
    s = owlState(s, { type: 'SELECT_TARGET_DEVICE', targetId: 'a' });
    expect(s.settings).toEqual({ FS: 48000 });
  });

  it('are cleared on request, and start empty on a new connection', () => {
    let s = connected(start(), 'a', 'OWL-MIDI-1');
    s = owlState(s, { type: 'DEVICE_SETTING_RECEIVED', name: 'FS', value: 48000 });
    expect(s.settings).toEqual({ FS: 48000 });
    s = owlState(s, { type: 'CLEAR_DEVICE_SETTINGS' });
    expect(s.settings).toEqual({});
    s = owlState(s, { type: 'DEVICE_SETTING_RECEIVED', name: 'FS', value: 48000 });
    s = connected(s, 'b', 'OWL-MIDI-2');
    expect(s.settings).toEqual({});
  });
});
