import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('actions', () => ({
  deviceDispatchPresetReceived: vi.fn(),
  deviceDispatchResourceReceived: vi.fn(),
  deviceDispatchDeviceUUIDReceived: vi.fn(),
  deviceDispatchProgramChange: vi.fn(),
  deviceDispatchControlChange: vi.fn(),
  owlDispatchPatchStatus: vi.fn(),
  owlDispatchFirmWareVersion: vi.fn(),
  owlDispatchProgramMessage: vi.fn(),
  owlDispatchProgramError: vi.fn(),
  owlDispatchConnectionLost: vi.fn(),
  owlDispatchNoReply: vi.fn()
}));

import * as actions from 'actions';
import * as owl from './owlCmd';
import { OpenWareMidiSysexCommand } from './openWareMidi';

class FakeMIDIOutput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.send = vi.fn(); }
}
class FakeMIDIInput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.onmidimessage = null; this.onstatechange = null; }
}

const sent = output => output.send.mock.calls.map(c => c[0]);
const isSysexCommand = (msg, command) => msg[0] === 0xF0 && msg[3] === command;

let inputs, outputs;

beforeEach(() => {
  vi.stubGlobal('MIDIOutput', FakeMIDIOutput);
  vi.stubGlobal('MIDIInput', FakeMIDIInput);
  inputs = [new FakeMIDIInput('i0', 'Keystation'), new FakeMIDIInput('i1', 'OWL-MIDI-1'), new FakeMIDIInput('i2', 'OWL-MIDI-2')];
  outputs = [new FakeMIDIOutput('o0', 'Keystation'), new FakeMIDIOutput('o1', 'OWL-MIDI-1'), new FakeMIDIOutput('o2', 'OWL-MIDI-2')];
  const map = list => new Map(list.map(p => [p.id, p]));
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn(() => Promise.resolve({ inputs: map(inputs), outputs: map(outputs) })) });
  vi.clearAllMocks();
});

afterEach(() => {
  owl.pollStatusStop();
  owl.getConnectionIds().forEach(id => { inputs.find(i => i.id === id).onstatechange({ port: { state: 'disconnected' } }); });
  vi.unstubAllGlobals();
});

describe('connecting devices by port name', () => {
  it('connects the port that was asked for, not the first OWL port', async () => {
    const r = await owl.connect('OWL-MIDI-2');
    expect(r.connectionId).toBe('i2');
    expect(r.connectedMidiInputPort).toBe(inputs[2]);
    expect(r.connectedMidiOutputPort).toBe(outputs[2]);
    expect(owl.getTargetId()).toBe('i2');
    expect(sent(outputs[1])).toEqual([]);
  });

  it('without a name connects the first OWL port that is not connected yet', async () => {
    expect((await owl.connect()).connectionId).toBe('i1');
    expect((await owl.connect()).connectionId).toBe('i2');
  });

  it('keeps the first device connected when a second one connects, and the newest is the target', async () => {
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    expect(owl.getConnectionIds()).toEqual(['i1', 'i2']);
    expect(owl.getTargetId()).toBe('i2');
  });

  it('fails for a port that does not exist', async () => {
    await expect(owl.connect('OWL-NOPE')).rejects.toThrow(/MIDI input/);
  });

  it('routes each device messages with its own connection id', async () => {
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    const fw = [0xF0, 0x7D, 0x7F, OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION, 0x76, 0x32, 0x00, 0xF7];
    inputs[1].onmidimessage({ data: fw });
    inputs[2].onmidimessage({ data: fw });
    const ids = actions.owlDispatchFirmWareVersion.mock.calls.map(c => c[1]);
    expect(ids).toEqual(['i1', 'i2']);
  });
});

describe('commands go to the target device', () => {
  const statsReply = [0xF0, 0x7D, 0x20, OpenWareMidiSysexCommand.SYSEX_PROGRAM_STATS, 0x4D, 0xF7];
  // The devices confirm every transfer at once.
  beforeEach(() => outputs.forEach((o, i) => o.send.mockImplementation(data => {
    if (data[0] === 0xB0 && data[2] === 0x24 && inputs[i].onmidimessage) inputs[i].onmidimessage({ data: statsReply });
  })));
  const fakeXhr = () => {
    vi.stubGlobal('XMLHttpRequest', class {
      open() {}
      send() { this.status = 200; this.response = new Uint8Array([0xF0, 0x7D, 0x7F, 0x01, 0x02, 0xF7]).buffer; this.onload({}); }
    });
  };

  it('loads and runs a patch on the target only, and on the other one after the target changes', async () => {
    fakeXhr();
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    outputs.forEach(o => o.send.mockClear());
    await owl.loadAndRunPatchOnDevice('p1');
    expect(sent(outputs[2]).length).toBeGreaterThan(1);
    expect(sent(outputs[1])).toEqual([]);

    expect(owl.setTarget('i1')).toBe(true);
    outputs.forEach(o => o.send.mockClear());
    await owl.loadAndRunPatchOnDevice('p1');
    expect(sent(outputs[1]).length).toBeGreaterThan(1);
    expect(sent(outputs[2])).toEqual([]);
  });

  it('stores a patch in a slot of the target device', async () => {
    fakeXhr();
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    owl.setTarget('i1');
    outputs.forEach(o => o.send.mockClear());
    await owl.storePatchInDeviceSlot('p1', 5);
    const store = sent(outputs[1]).find(m => m[0] === 0xF0 && m.length === 10 && m[8] === 5);
    expect(store).toBeTruthy();
    expect(sent(outputs[2])).toEqual([]);
  });

  it('sends stats requests, notes and parameters to the target', async () => {
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    owl.setTarget('i1');
    outputs.forEach(o => o.send.mockClear());
    owl.sendNoteOn(60, 100);
    owl.requestDevicePresets();
    expect(sent(outputs[1])).toContainEqual([0x90, 60, 100]);
    expect(sent(outputs[2])).toEqual([]);
  });

  it('refuses an unknown target', async () => {
    await owl.connect('OWL-MIDI-1');
    expect(owl.setTarget('nope')).toBe(false);
    expect(owl.getTargetId()).toBe('i1');
  });
});

describe('a device that goes away', () => {
  it('leaves the other device as the target', async () => {
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    inputs[2].onstatechange({ port: { state: 'disconnected' } });
    expect(owl.getConnectionIds()).toEqual(['i1']);
    expect(owl.getTargetId()).toBe('i1');
    expect(actions.owlDispatchConnectionLost).toHaveBeenCalledWith('i2', 'i1');
  });
});

describe('detecting and disconnecting devices', () => {
  it('lists the OWL ports that are not connected yet', async () => {
    expect(await owl.detectDevices()).toEqual(['OWL-MIDI-1', 'OWL-MIDI-2']);
    await owl.connect('OWL-MIDI-1');
    expect(await owl.detectDevices()).toEqual(['OWL-MIDI-2']);
  });

  it('disconnects the target, stops listening to it and hands over to the other device', async () => {
    await owl.connect('OWL-MIDI-1');
    await owl.connect('OWL-MIDI-2');
    expect(owl.disconnect()).toBe(true);
    expect(inputs[2].onmidimessage).toBeNull();
    expect(owl.getConnectionIds()).toEqual(['i1']);
    expect(owl.getTargetId()).toBe('i1');
    expect(actions.owlDispatchConnectionLost).toHaveBeenCalledWith('i2', 'i1');
    expect(owl.disconnect()).toBe(true);
    expect(owl.getConnectionIds()).toEqual([]);
    expect(owl.getTargetId()).toBeNull();
    expect(owl.disconnect()).toBe(false);
  });
});
