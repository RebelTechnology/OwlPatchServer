// Device settings, store and reset, and the backup of patches and resources, against the simulated device.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ state: null, downloads: [] }));

vi.mock('actions', async () => {
  const { default: owlState } = await import('../src/reducers/owlState');
  return {
    deviceDispatchPresetReceived: vi.fn(),
    deviceDispatchResourceReceived: vi.fn(),
    deviceDispatchDeviceUUIDReceived: vi.fn(),
    deviceDispatchProgramChange: vi.fn(),
    deviceDispatchControlChange: vi.fn(),
    deviceDispatchSettingReceived: vi.fn(({ name, value }) => {
      h.state = owlState(h.state, { type: 'DEVICE_SETTING_RECEIVED', name, value });
    }),
    owlDispatchPatchStatus: vi.fn(),
    owlDispatchFirmWareVersion: vi.fn(),
    owlDispatchProgramMessage: vi.fn(),
    owlDispatchProgramError: vi.fn(),
    owlDispatchConnectionLost: vi.fn(),
    owlDispatchNoReply: vi.fn()
  };
});
vi.mock('constants', () => ({ API_END_POINT: '/api' }));
vi.mock('../src/lib/deviceBackup', async importOriginal => ({
  ...(await importOriginal()),
  downloadBackup: files => { h.downloads.push(files); }
}));

import owlState from '../src/reducers/owlState';
import * as owl from '../src/lib/owlCmd';
import { backupPlan } from '../src/lib/deviceBackup';
import { readZip } from '../src/lib/zip';
import { REPORTED_NAMES } from '../src/lib/deviceSettings';
import setDeviceSetting from '../src/actions/setDeviceSetting';
import setDeviceMidiChannel from '../src/actions/setDeviceMidiChannel';
import storeDeviceSettings from '../src/actions/storeDeviceSettings';
import resetDeviceSettings from '../src/actions/resetDeviceSettings';
import backupDevice from '../src/actions/backupDevice';
import { makeZip } from '../src/lib/zip';
import { SimulatedDevice, DEFAULT_SETTINGS, makePatch } from './simulatedDevice';

class FakeMIDIOutput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.send = vi.fn(); }
}
class FakeMIDIInput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.onmidimessage = null; this.onstatechange = null; }
}

let input, output, device, dispatch;
const REQUEST_CONFIGURATION = 3;

async function connectDevice(options = {}, { patches = [], resources = [] } = {}) {
  input = new FakeMIDIInput('i1', 'OWL-MIDI-1');
  output = new FakeMIDIOutput('o1', 'OWL-MIDI-1');
  device = new SimulatedDevice({ ...options, reply: data => input.onmidimessage({ data }) });
  patches.forEach(([slot, name, data]) => device.patches.set(slot, { name, data: data || [1, 2, 3] }));
  resources.forEach(([name, data]) => device.resources.set(name, data));
  output.send.mockImplementation(data => {
    if (data[0] === 0xF0) device.receive(data);
    else if ((data[0] & 0xF0) === 0xB0) device.receiveControlChange(data);
  });
  const map = p => new Map([[p.id, p]]);
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn(() => Promise.resolve({ inputs: map(input), outputs: map(output) })) });
  await owl.connect('OWL-MIDI-1');
  h.state = owlState(undefined, { type: '@@INIT' });
  device.controlChanges.length = 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  h.downloads = [];
  vi.stubGlobal('MIDIOutput', FakeMIDIOutput);
  vi.stubGlobal('MIDIInput', FakeMIDIInput);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const getState = () => ({ owlState: { presets: h.presets || [], resources: h.resources || [] } });
  dispatch = action => {
    if (typeof action === 'function') return action(dispatch, getState);
    h.state = owlState(h.state, action);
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

describe('reading the settings', () => {
  it('asks with controller 67 and value 3, and receives every setting the device reports', async () => {
    await connectDevice({ settings: { FS: 96000, BS: 128, IO: -300, BL: 1 } });
    owl.requestDeviceSettings();

    expect(output.send).toHaveBeenCalledWith([0xB0, 67, REQUEST_CONFIGURATION]);
    expect(device.controlChanges).toContain(REQUEST_CONFIGURATION);
    expect(h.state.settings).toEqual({ ...DEFAULT_SETTINGS, FS: 96000, BS: 128, IO: -300, BL: 1 });
    expect(Object.keys(h.state.settings).sort()).toEqual([...REPORTED_NAMES].sort());
  });

  it('keeps a device that has not answered at no settings', async () => {
    await connectDevice();
    expect(h.state.settings).toEqual({});
  });

  it('reads a value with a sign and a value of 32 bits', async () => {
    await connectDevice({ settings: { IS: -4096, OO: 0x7FFFFFFF } });
    owl.requestDeviceSettings();
    expect(h.state.settings.IS).toBe(-4096);
    expect(h.state.settings.OO).toBe(0x7FFFFFFF);
  });
});

describe('setting', () => {
  it('sends the name and the value in hexadecimal as a configuration message', async () => {
    await connectDevice();
    await owl.sendSetting('OG', 100);
    expect(output.send).toHaveBeenLastCalledWith([0xF0, 0x7D, 0x52, 0x03, 0x4F, 0x47, 0x36, 0x34, 0xF7], 0);
    expect(device.applied.OG).toBe(100);
    expect(device.errors).toEqual([]);
  });

  it('sends a negative gain', async () => {
    await connectDevice({ chip: 'pcm3168a' });
    await owl.sendSetting('IG', -20);
    expect(device.applied.IG).toBe(-20);
  });

  it('refuses a name or a value that is not one before it sends anything', async () => {
    await connectDevice();
    const before = output.send.mock.calls.length;
    await expect(owl.sendSetting('OGX', 1)).rejects.toThrow();
    await expect(owl.sendSetting('og', 1)).rejects.toThrow();
    await expect(owl.sendSetting('OG', 1.5)).rejects.toThrow();
    await expect(owl.sendSetting('OG', NaN)).rejects.toThrow();
    expect(output.send.mock.calls.length).toBe(before);
  });

  it('shows a reported setting after the device is asked again', async () => {
    await connectDevice();
    await dispatch(setDeviceSetting('BY', 1));
    expect(h.state.settings.BY).toBe(1);
    await dispatch(setDeviceSetting('SW', 1));
    expect(h.state.settings).toMatchObject({ BY: 1, SW: 1 });
  });

  it('never shows a setting the device does not report', async () => {
    await connectDevice();
    for (const [name, value] of [['IG', 40], ['OG', 100], ['HP', 1], ['MO', 2], ['BE', 1], ['BM', 1], ['EP', 1]])
      await dispatch(setDeviceSetting(name, value));
    await dispatch(setDeviceMidiChannel('input', 3));
    owl.requestDeviceSettings();

    expect(Object.keys(h.state.settings).sort()).toEqual([...REPORTED_NAMES].sort());
    expect(device.applied).toMatchObject({ OG: 100, HP: 1, MO: 2, BE: 1, BM: 1, EP: 1, MI: 3 });
  });

  it('is ignored by a codec that does not implement it, which the page does not offer', async () => {
    await connectDevice({ chip: 'cs4271' });
    await owl.sendSetting('IG', 40);
    expect(device.ignored).toEqual(['IG']);
    expect(device.applied.IG).toBeUndefined();
  });
});

describe('the MIDI channel', () => {
  it('moves the device to the channel, and the app follows so that its requests are still answered', async () => {
    await connectDevice();
    await dispatch(setDeviceMidiChannel('input', 4));
    expect(device.channel).toBe(4);

    owl.requestDeviceSettings();
    expect(output.send).toHaveBeenLastCalledWith([0xB4, 67, REQUEST_CONFIGURATION]);
    expect(h.state.settings.FS).toBe(48000);
  });

  it('goes back to omni, which every request reaches', async () => {
    await connectDevice({ channel: 2 });
    await dispatch(setDeviceMidiChannel('input', -1));
    expect(device.channel).toBeNull();
  });

  it('sets the output channel without changing where the app sends', async () => {
    await connectDevice();
    await dispatch(setDeviceMidiChannel('output', 7));
    expect(device.applied.MO).toBe(7);
    expect(device.channel).toBeNull();
    owl.requestDeviceSettings();
    expect(output.send).toHaveBeenLastCalledWith([0xB0, 67, REQUEST_CONFIGURATION]);
  });

  it('refuses a channel the device does not have', async () => {
    await connectDevice();
    const before = output.send.mock.calls.length;
    await dispatch(setDeviceMidiChannel('input', 16));
    await dispatch(setDeviceMidiChannel('input', -2));
    await dispatch(setDeviceMidiChannel('output', 1.5));
    expect(output.send.mock.calls.length).toBe(before);
  });
});

describe('store and reset', () => {
  it('stores what the device holds', async () => {
    await connectDevice();
    await owl.sendSetting('BS', 128);
    await owl.sendSetting('OG', 90);
    const done = dispatch(storeDeviceSettings());
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(device.storedSettings.settings.BS).toBe(128);
    expect(device.storedSettings.applied.OG).toBe(90);
    expect(device.errors).toEqual([]);
  });

  it('returns the settings to their defaults, and reads them again once the device answers', async () => {
    await connectDevice({ busyMs: 1000 });
    await owl.sendSetting('BS', 128);
    owl.requestDeviceSettings();
    expect(h.state.settings.BS).toBe(128);

    const done = dispatch(resetDeviceSettings());
    expect(h.state.settings).toEqual({});
    await vi.advanceTimersByTimeAsync(500);
    expect(h.state.settings).toEqual({});

    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(device.settingsResets).toBe(1);
    expect(device.applied).toEqual({});
    expect(h.state.settings).toEqual(DEFAULT_SETTINGS);
  });
});

describe('reading a slot', () => {
  const pattern = size => Uint8Array.from({ length: size }, (_, i) => (i * 131 + 7) & 0xFF);

  it.each([0, 1, 6, 7, 202, 203, 204, 406, 1000])('reads %i bytes of a resource, checked against its checksum', async size => {
    await connectDevice({}, { resources: [['a.bin', pattern(size)]] });
    const bytes = await owl.readDeviceSlot(40);
    expect(Array.from(bytes)).toEqual(Array.from(pattern(size)));
  });

  it('reads a patch', async () => {
    const patch = makePatch('Tone', 500);
    await connectDevice({}, { patches: [[3, 'Tone', patch]] });
    expect(Array.from(await owl.readDeviceSlot(3))).toEqual(Array.from(patch));
  });

  it('rejects data whose checksum does not match', async () => {
    await connectDevice({}, { resources: [['a.bin', pattern(50)]] });
    const reply = device.reply;
    device.reply = data => reply(data[3] === 0x10 && data[8] === 2 ? [...data.slice(0, 13), data[13] ^ 1, 0xF7] : data);
    await expect(owl.readDeviceSlot(40)).rejects.toThrow(/checksum/);
  });

  it('rejects a slot with nothing in it when the device sends nothing', async () => {
    await connectDevice();
    const read = owl.readDeviceSlot(5);
    const rejected = expect(read).rejects.toThrow(/did not send slot 5/);
    await vi.advanceTimersByTimeAsync(6000);
    await rejected;
    expect(device.errors).toEqual(['Invalid SEND command']);
  });

  it('rejects when the device goes away', async () => {
    await connectDevice({}, { resources: [['a.bin', pattern(50)]] });
    device.reply = () => {};
    const read = owl.readDeviceSlot(40);
    const rejected = expect(read).rejects.toThrow(/disconnected/);
    input.onstatechange({ port: { state: 'disconnected' } });
    await rejected;
  });

  it('reads one slot at a time', async () => {
    await connectDevice({}, { resources: [['a.bin', pattern(50)]] });
    device.reply = () => {};
    const first = owl.readDeviceSlot(40);
    first.catch(() => {});
    await expect(owl.readDeviceSlot(41)).rejects.toThrow(/already/);
    await vi.advanceTimersByTimeAsync(6000);
    await first.catch(() => {});
  });

  it('refuses a slot the device cannot have', async () => {
    await connectDevice();
    const before = output.send.mock.calls.length;
    await expect(owl.readDeviceSlot(0)).rejects.toThrow();
    await expect(owl.readDeviceSlot(1.5)).rejects.toThrow();
    expect(output.send.mock.calls.length).toBe(before);
  });
});

describe('backup', () => {
  const pattern = size => Uint8Array.from({ length: size }, (_, i) => (i * 17 + 3) & 0xFF);

  it('lists patches in slots 1 to 39, then resources, and leaves out the running patch and slot 40', () => {
    const plan = backupPlan(
      [{ slot: 0, name: 'Running' }, { slot: 12, name: 'Echo/Delay' }, { slot: 2, name: 'Tone' }, { slot: 40, name: 'Edge' }],
      [{ slot: 41, name: 'b.wav' }, { slot: 40, name: 'a:1.wav' }]
    );
    expect(plan).toEqual([
      { slot: 2, path: 'patches/02-Tone.bin' },
      { slot: 12, path: 'patches/12-Echo_Delay.bin' },
      { slot: 40, path: 'resources/a_1.wav' },
      { slot: 41, path: 'resources/b.wav' }
    ]);
  });

  it('downloads a zip of every patch and resource on the device', async () => {
    const patch = makePatch('Tone', 300);
    await connectDevice({}, { patches: [[2, 'Tone', patch]], resources: [['a.wav', pattern(500)], ['b.wav', pattern(7)]] });
    h.presets = [{ slot: 0, name: 'Running' }, { slot: 2, name: 'Tone' }];
    h.resources = [{ slot: 40, name: 'a.wav' }, { slot: 41, name: 'b.wav' }];
    const progress = [];

    const count = await dispatch(backupDevice((done, total) => progress.push([done, total])));

    expect(count).toBe(3);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(h.downloads).toHaveLength(1);
    const zip = readZip(makeZip(h.downloads[0]));
    expect(zip.map(f => f.name)).toEqual(['patches/02-Tone.bin', 'resources/a.wav', 'resources/b.wav']);
    expect(Array.from(zip[0].data)).toEqual(Array.from(patch));
    expect(Array.from(zip[1].data)).toEqual(Array.from(pattern(500)));
    expect(Array.from(zip[2].data)).toEqual(Array.from(pattern(7)));
  });

  it('shows what failed and downloads nothing when a slot cannot be read', async () => {
    await connectDevice({}, { resources: [['a.wav', pattern(20)]] });
    h.presets = [];
    h.resources = [{ slot: 40, name: 'a.wav' }, { slot: 41, name: 'gone.wav' }];

    const done = dispatch(backupDevice());
    await vi.advanceTimersByTimeAsync(6000);

    expect(await done).toBe(0);
    expect(h.downloads).toEqual([]);
  });

  it('has nothing to download from an empty device', async () => {
    await connectDevice();
    h.presets = [];
    h.resources = [];
    expect(await dispatch(backupDevice())).toBe(0);
    expect(h.downloads).toEqual([]);
  });
});
