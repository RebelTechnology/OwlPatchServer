// The device lists after a store, save, erase or reset, against a simulated device that is busy for a while
// and answers lists from what it has finished until then.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ presets: [], resources: [] }));

vi.mock('actions', () => ({
  deviceDispatchPresetReceived: vi.fn(p => { h.presets = [...h.presets.filter(x => x.slot !== p.slot), p]; }),
  deviceDispatchResourceReceived: vi.fn(r => { h.resources = [...h.resources.filter(x => x.slot !== r.slot), r]; }),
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
vi.mock('constants', () => ({ API_END_POINT: '/api' }));
vi.mock('../src/actions/prepareDeviceBuild', () => ({ default: () => () => Promise.resolve() }));

import * as owl from '../src/lib/owlCmd';
import eraseDeviceStorage from '../src/actions/eraseDeviceStorage';
import deleteDevicePresetFromSlot from '../src/actions/deleteDevicePresetFromSlot';
import deleteDeviceResourceFromSlot from '../src/actions/deleteDeviceResourceFromSlot';
import resetDevice from '../src/actions/resetDevice';
import storeResourceOnDevice from '../src/actions/storeResourceOnDevice';
import storePatchInDeviceSlot from '../src/actions/storePatchInDeviceSlot';
import { SimulatedDevice, makePatch, encodeInt, crc32 } from './simulatedDevice';

class FakeMIDIOutput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.send = vi.fn(); }
}
class FakeMIDIInput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.onmidimessage = null; this.onstatechange = null; }
}

let input, output, device, dispatch;
const PRESET_NAMES = 0x01;
const RESOURCE_NAMES = 0x04;
const listRequests = () => device.controlChanges.filter(v => v === PRESET_NAMES || v === RESOURCE_NAMES);

async function connectDevice(options, { patches = [], resources = [] } = {}) {
  input = new FakeMIDIInput('i1', 'OWL-MIDI-1');
  output = new FakeMIDIOutput('o1', 'OWL-MIDI-1');
  device = new SimulatedDevice({ ...options, reply: data => input.onmidimessage({ data }) });
  patches.forEach(([slot, name]) => device.patches.set(slot, { name, data: [1, 2, 3] }));
  resources.forEach(name => device.resources.set(name, [1, 2, 3, 4]));
  output.send.mockImplementation(data => {
    if (data[0] === 0xF0) device.receive(data);
    else if ((data[0] & 0xF0) === 0xB0) device.receiveControlChange(data);
  });
  const map = p => new Map([[p.id, p]]);
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn(() => Promise.resolve({ inputs: map(input), outputs: map(output) })) });
  await owl.connect('OWL-MIDI-1');
  h.presets = patches.map(([slot, name]) => ({ slot, name, size: 3, crc: 0 }));
  h.resources = resources.map((name, i) => ({ slot: 40 + i, name, size: 4 }));
  device.controlChanges.length = 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MIDIOutput', FakeMIDIOutput);
  vi.stubGlobal('MIDIInput', FakeMIDIInput);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const getState = () => ({ owlState: { resources: h.resources } });
  dispatch = action => {
    if (typeof action === 'function') return action(dispatch, getState);
    if (action.type === 'CLEAR_PRESET_LIST') h.presets = [];
    if (action.type === 'CLEAR_RESOURCE_LIST') h.resources = [];
    return action;
  };
});

afterEach(() => {
  owl.pollStatusStop();
  owl.getConnectionIds().forEach(() => input.onstatechange({ port: { state: 'disconnected' } }));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const names = list => list.map(x => x.name).sort();

describe('lists after an erase', () => {
  const stored = { patches: [[1, 'One'], [2, 'Two']], resources: ['a.wav', 'b.wav'] };

  it('are not requested while the device is still erasing, and are right when it has finished', async () => {
    await connectDevice({ busyMs: 3000 }, stored);
    dispatch(eraseDeviceStorage());
    await vi.advanceTimersByTimeAsync(1500);
    expect(listRequests()).toEqual([]);
    expect(h.presets).toEqual([]);

    await vi.advanceTimersByTimeAsync(2500);
    expect(listRequests().length).toBeGreaterThan(0);
    expect(h.presets).toEqual([]);
    expect(h.resources).toEqual([]);
    expect([...device.patches.keys(), ...device.resources.keys()]).toEqual([]);
  });

  it('are right after one patch is deleted', async () => {
    await connectDevice({ busyMs: 3000 }, stored);
    dispatch(deleteDevicePresetFromSlot(1));
    await vi.advanceTimersByTimeAsync(1500);
    expect(listRequests()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(names(h.presets)).toEqual(['Two']);
  });

  it('are right after one resource is deleted', async () => {
    await connectDevice({ busyMs: 3000 }, stored);
    dispatch(deleteDeviceResourceFromSlot(40));
    await vi.advanceTimersByTimeAsync(1500);
    expect(listRequests()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(names(h.resources)).toEqual(['b.wav']);
    expect(h.resources[0].slot).toBe(40);
  });

  it('are requested at once from a device that is not busy', async () => {
    await connectDevice({}, stored);
    dispatch(deleteDevicePresetFromSlot(2));
    await vi.advanceTimersByTimeAsync(10);
    expect(names(h.presets)).toEqual(['One']);
  });

  it('are requested after a reset only when the device answers again', async () => {
    await connectDevice({ busyMs: 3000 }, stored);
    dispatch(resetDevice());
    await vi.advanceTimersByTimeAsync(1500);
    expect(listRequests()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(names(h.presets)).toEqual(['One', 'Two']);
  });

  it('are not requested from a device that is gone', async () => {
    await connectDevice({ busyMs: 60000 }, stored);
    dispatch(eraseDeviceStorage());
    await vi.advanceTimersByTimeAsync(1000);
    owl.disconnect();
    await vi.advanceTimersByTimeAsync(20000);
    expect(listRequests()).toEqual([]);
  });

  it('are requested after the time limit when the device never answers', async () => {
    await connectDevice({ busyMs: 60000 }, stored);
    dispatch(eraseDeviceStorage());
    await vi.advanceTimersByTimeAsync(9000);
    expect(listRequests()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(listRequests().length).toBeGreaterThan(0);
  });
});

describe('lists after a store or a save', () => {
  it('show the new resource', async () => {
    await connectDevice({ busyMs: 2000 }, { resources: ['a.wav'] });
    const data = Uint8Array.from([1, 2, 3, 4, 5]);
    const done = dispatch(storeResourceOnDevice({ name: 'b.wav', arrayBuffer: () => Promise.resolve(data.buffer) }));
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    await vi.advanceTimersByTimeAsync(100);
    expect(names(h.resources)).toEqual(['a.wav', 'b.wav']);
  });

  it('show the new patch', async () => {
    await connectDevice({}, { patches: [[1, 'One']] });
    const patch = makePatch('Tone', 50);
    const head = index => [0xF0, 0x7D, 0x52, 0x10, ...encodeInt(index)];
    const encoded = [];
    for (let i = 0; i < patch.length; i += 7) {
      const group = Array.from(patch.slice(i, i + 7));
      encoded.push(group.reduce((a, b, k) => a | ((b >> 7) << k), 0), ...group.map(b => b & 0x7F));
    }
    const body = [
      ...head(0), ...encodeInt(patch.length), 0xF7,
      ...head(1), ...encoded, 0xF7,
      ...head(2), ...encodeInt(crc32(Array.from(patch))), 0xF7
    ];
    vi.stubGlobal('XMLHttpRequest', class {
      open() {}
      send() { this.status = 200; this.response = Uint8Array.from(body).buffer; this.onload({}); }
    });
    const done = dispatch(storePatchInDeviceSlot({ _id: 'p1' }, 5));
    await vi.advanceTimersByTimeAsync(500);
    await done;
    await vi.advanceTimersByTimeAsync(100);
    expect(names(h.presets)).toEqual(['One', 'Tone']);
  });
});
