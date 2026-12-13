// The firmware loader and the resource loader of owlCmd, against a simulated device that follows
// docs/device-loader-interface.md.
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
vi.mock('constants', () => ({ API_END_POINT: '/api' }));

import * as actions from 'actions';
import * as owl from '../src/lib/owlCmd';
import {
  MIN_PATCH_SLOT, MAX_PATCH_SLOT, MAX_PATCH_SIZE, MAX_RESOURCE_SIZE, MAX_RESOURCES, OpenWareMidiSysexCommand
} from '../src/lib/openWareMidi';
import {
  SimulatedDevice, crc32, decodeInt, encodeInt, decode7bit, makePatch, MAX_MESSAGE_SIZE
} from './simulatedDevice';

const UPLOAD = OpenWareMidiSysexCommand.SYSEX_FIRMWARE_UPLOAD;
const STORE = OpenWareMidiSysexCommand.SYSEX_FIRMWARE_STORE;
const SAVE = OpenWareMidiSysexCommand.SYSEX_FIRMWARE_SAVE;
const RUN = OpenWareMidiSysexCommand.SYSEX_FIRMWARE_RUN;

class FakeMIDIOutput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.send = vi.fn(); }
}
class FakeMIDIInput {
  constructor(id, name) { this.id = id; this.name = name; this.state = 'connected'; this.onmidimessage = null; this.onstatechange = null; }
}

let input, output, device;

async function connectDevice(options) {
  input = new FakeMIDIInput('i1', 'OWL-MIDI-1');
  output = new FakeMIDIOutput('o1', 'OWL-MIDI-1');
  device = new SimulatedDevice({ ...options, reply: data => input.onmidimessage({ data }) });
  output.send.mockImplementation(data => {
    if (data[0] === 0xF0) device.receive(data);
    else if ((data[0] & 0xF0) === 0xB0) device.receiveControlChange(data);
  });
  const map = p => new Map([[p.id, p]]);
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn(() => Promise.resolve({ inputs: map(input), outputs: map(output) })) });
  await owl.connect('OWL-MIDI-1');
  output.send.mockClear();
  device.received.length = 0;
}

beforeEach(() => {
  vi.stubGlobal('MIDIOutput', FakeMIDIOutput);
  vi.stubGlobal('MIDIInput', FakeMIDIInput);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.clearAllMocks();
});

afterEach(() => {
  owl.pollStatusStop();
  owl.getConnectionIds().forEach(() => input.onstatechange({ port: { state: 'disconnected' } }));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sentMessages = () => output.send.mock.calls.map(c => Array.from(c[0]));
const sysex = command => sentMessages().filter(m => m[0] === 0xF0 && m[3] === command);

function resourceFile(name, bytes) {
  const data = Uint8Array.from(bytes);
  return { name, arrayBuffer: () => Promise.resolve(data.buffer) };
}

const pattern = size => Array.from({ length: size }, (_, i) => (i * 131 + 7) & 0xFF);

// What the definition says a host sends to upload `bytes`: an independent encoder.
function uploadMessages(bytes) {
  const head = index => [0xF0, 0x7D, 0x52, UPLOAD, ...encodeInt(index)];
  const messages = [[...head(0), ...encodeInt(bytes.length), 0xF7]];
  const encoded = [];
  for (let i = 0; i < bytes.length; i += 7) {
    const group = bytes.slice(i, i + 7);
    encoded.push(group.reduce((h, b, k) => h | ((b >> 7) << k), 0), ...group.map(b => b & 0x7F));
  }
  for (let i = 0; i < encoded.length; i += 240)
    messages.push([...head(messages.length), ...encoded.slice(i, i + 240), 0xF7]);
  messages.push([...head(messages.length), ...encodeInt(crc32(bytes)), 0xF7]);
  return messages;
}

function fakeXhr(bytes) {
  const body = uploadMessages(Array.from(bytes)).flat();
  vi.stubGlobal('XMLHttpRequest', class {
    open(method, url) { XMLHttpRequest.urls.push(url); }
    send() { this.status = 200; this.response = Uint8Array.from(body).buffer; this.onload({}); }
  });
  XMLHttpRequest.urls = [];
}

describe('simulated device', () => {
  const run = (bytes, edit = m => m) => {
    const d = new SimulatedDevice();
    edit(uploadMessages(bytes)).forEach(m => d.receive(m));
    return d;
  };

  it('accepts an upload that follows the definition', () => {
    const d = run(pattern(500));
    expect(d.error).toBeNull();
    expect(d.ready).toBe(true);
    expect(d.data).toEqual(pattern(500));
  });

  it('records a bad checksum', () => {
    expect(run(pattern(20), m => { m[m.length - 1][13] ^= 1; return m; }).error).toBe('Invalid SysEx checksum');
  });

  it('records a package out of sequence', () => {
    expect(run(pattern(500), m => { m.splice(1, 1); return m; }).error).toBe('SysEx package out of sequence');
  });

  it('records a data package that goes past the announced size', () => {
    expect(run(pattern(10), m => { m[0] = [...m[0].slice(0, 9), ...encodeInt(5), 0xF7]; return m; }).error).toBe('SysEx package too big');
  });

  it('records a short checksum', () => {
    expect(run(pattern(10), m => { m[m.length - 1] = m[m.length - 1].slice(0, 11).concat(0xF7); return m; }).error)
      .toBe('Missing checksum');
  });

  it('records a package with no data after the data is complete', () => {
    expect(run(pattern(210), m => { m.splice(m.length - 1, 0, [...m[1].slice(0, 4), ...encodeInt(2), 0, 0xF7]); m[m.length - 1].splice(4, 5, ...encodeInt(3)); return m; }).error)
      .toBe('Missing checksum');
  });

  it('records an upload larger than its capacity', () => {
    const d = new SimulatedDevice({ capacity: 100 });
    uploadMessages(pattern(101)).forEach(m => d.receive(m));
    expect(d.error).toBe('SysEx too big');
  });

  it('records a bad name and a bad slot', () => {
    const d = run(pattern(10));
    d.receive([0xF0, 0x7D, 0x52, SAVE, ...Array.from('sixteen_chars_ab', c => c.charCodeAt(0)), 0, 0xF7]);
    expect(d.error).toBe('Invalid SAVE name');

    const p = run(Array.from(makePatch()));
    p.receive([0xF0, 0x7D, 0x52, STORE, ...encodeInt(41), 0xF7]);
    expect(p.error).toBe('Invalid STORE slot');
  });

  it('keeps the first error until a new upload starts', () => {
    const d = run(pattern(20), m => { m[m.length - 1][13] ^= 1; return m; });
    d.receive([0xF0, 0x7D, 0x52, RUN, 0xF7]);
    expect(d.errors).toEqual(['Invalid SysEx checksum', 'No program to run']);
    expect(d.error).toBe('Invalid SysEx checksum');
    d.receive(uploadMessages(pattern(5))[0]);
    expect(d.error).toBeNull();
  });
});

describe('resource loader', () => {
  const sizes = [0, 1, 6, 7, 8, 209, 210, 211, 419, 420, 421, 630, 2100];

  it.each(sizes)('saves a resource of %i bytes with the right checksum', async size => {
    await connectDevice();
    const bytes = pattern(size);
    await owl.storeResourceOnDevice(resourceFile('sample.wav', bytes));
    expect(device.errors).toEqual([]);
    expect(device.resources.get('sample.wav')).toEqual(bytes);
    expect(crc32(device.resources.get('sample.wav'))).toBe(crc32(bytes));
  });

  it('sends the size, the data, the checksum and the save command, in this order', async () => {
    await connectDevice();
    const bytes = pattern(1000);
    await owl.storeResourceOnDevice(resourceFile('kick.wav', bytes));

    const messages = sentMessages().filter(m => m[0] === 0xF0);
    const expected = uploadMessages(bytes);
    expect(messages.slice(0, -1)).toEqual(expected);
    expect(messages[messages.length - 1])
      .toEqual([0xF0, 0x7D, 0x52, SAVE, ...Array.from('kick.wav', c => c.charCodeAt(0)), 0x00, 0xF7]);

    const indexes = messages.slice(0, -1).map(m => decodeInt(m.slice(4, 9)));
    expect(indexes).toEqual(indexes.map((_, i) => i));
    expect(decodeInt(messages[0].slice(9, 14))).toBe(1000);
    expect(decodeInt(messages[messages.length - 2].slice(9, 14))).toBe(crc32(bytes));
  });

  it('puts 240 encoded bytes in each data message, 250 bytes with the framing, and only 7-bit bytes', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('big.bin', pattern(2100)));
    const data = sysex(UPLOAD).slice(1, -1);
    expect(data.length).toBe(10);
    data.slice(0, -1).forEach(m => expect(m.length).toBe(250));
    sentMessages().forEach(m => {
      expect(m.length).toBeLessThanOrEqual(MAX_MESSAGE_SIZE);
      expect(m.slice(1, -1).every(b => b < 0x80)).toBe(true);
    });
    expect(decode7bit(data.flatMap(m => m.slice(9, -1)))).toEqual(pattern(2100));
  });

  it('sends no data message for a file that fills the last group exactly', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('exact.bin', pattern(210)));
    const data = sysex(UPLOAD).slice(1, -1);
    expect(data.length).toBe(1);
    expect(data[0].length).toBe(250);
  });

  it('reaches the device only when it has been sent: the promise resolves after the save command', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)));
    expect(device.resources.has('a.wav')).toBe(true);
  });

  it('fails with the message of the device when it refuses the resource', async () => {
    await connectDevice({ capacity: 100 });
    await expect(owl.storeResourceOnDevice(resourceFile('big.bin', pattern(101)))).rejects.toThrow('Error 0x0001 SysEx too big');
    expect(device.resources.size).toBe(0);
    expect(actions.owlDispatchPatchStatus).not.toHaveBeenCalled();
  });

  it('shows the stats of a device without an error', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)));
    owl.pollStatus();
    expect(actions.owlDispatchPatchStatus).toHaveBeenCalledWith('Memory: 1234', 'i1');
    expect(actions.owlDispatchProgramError).not.toHaveBeenCalled();
  });
});

describe('resource names', () => {
  it('accepts a name of 15 characters', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('kick_sample.wav', pattern(10)));
    expect(device.errors).toEqual([]);
    expect(device.resources.has('kick_sample.wav')).toBe(true);
  });

  it.each([
    ['a name of 16 characters', 'kick_sample1.wavx', /16|17|at most 15/],
    ['a name of 20 characters', 'long_sample_name.wav', /20 characters/],
    ['a name with a non-ASCII character', 'kick\u00e9.wav', /ASCII/],
    ['a name with a character above 0xFF', 'kick\u4e2d.wav', /ASCII/],
    ['a name with a NUL', 'kick\u0000.wav', /ASCII/],
    ['an empty name', '', /no name/]
  ])('refuses %s and sends nothing', async (_, name, message) => {
    await connectDevice();
    await expect(owl.storeResourceOnDevice(resourceFile(name, pattern(10)))).rejects.toThrow(message);
    expect(output.send).not.toHaveBeenCalled();
  });

  it('sends only bytes below 0x80 in the save command', async () => {
    await connectDevice();
    await owl.storeResourceOnDevice(resourceFile('~ok_name 1', pattern(10)));
    const [save] = sysex(SAVE);
    expect(save.slice(1, -1).every(b => b < 0x80)).toBe(true);
  });

  it('describes the rule in resourceNameError', () => {
    expect(owl.resourceNameError('kick_sample.wav')).toBeNull();
    expect(owl.resourceNameError('x')).toBeNull();
    expect(owl.resourceNameError('long_sample_name.wav')).toMatch(/at most 15/);
    expect(owl.resourceNameError(undefined)).toMatch(/no name/);
  });
});

describe('firmware loader', () => {
  it('uploads a patch and stores it in a slot, in this order', async () => {
    await connectDevice();
    const patch = makePatch('Tone', 700);
    fakeXhr(patch);
    await owl.storePatchInDeviceSlot('p1', 5);

    expect(XMLHttpRequest.urls[0]).toBe('/api/builds/p1?format=sysex&download=1');
    const messages = sentMessages().filter(m => m[0] === 0xF0);
    const commands = messages.map(m => m[3]);
    expect(commands.slice(0, -1).every(c => c === UPLOAD)).toBe(true);
    expect(commands[commands.length - 1]).toBe(STORE);
    expect(messages[messages.length - 1]).toEqual([0xF0, 0x7D, 0x52, STORE, 0, 0, 0, 0, 5, 0xF7]);
    expect(messages.slice(0, -1)).toEqual(uploadMessages(Array.from(patch)));

    expect(device.errors).toEqual([]);
    expect(device.patches.get(5).name).toBe('Tone');
    expect(device.patches.get(5).data).toEqual(Array.from(patch));
  });

  it('asks for the build of the platform of the device', async () => {
    await connectDevice();
    fakeXhr(makePatch());
    await owl.storePatchInDeviceSlot('p1', 5, 'OWL3');
    expect(XMLHttpRequest.urls[0]).toBe('/api/builds/p1?format=sysex&download=1&platform=OWL3');
  });

  it('uploads a patch and runs it, without storing it', async () => {
    await connectDevice();
    const patch = makePatch('Tone');
    fakeXhr(patch);
    await owl.loadAndRunPatchOnDevice('p1');
    expect(sentMessages().filter(m => m[0] === 0xF0).pop()).toEqual([0xF0, 0x7D, 0x52, RUN, 0xF7]);
    expect(device.errors).toEqual([]);
    expect(device.running).toEqual(Array.from(patch));
    expect(device.patches.size).toBe(0);
  });

  it('sends the upload messages in the order of the file, as they are', async () => {
    await connectDevice();
    const patch = makePatch('Tone', 3000);
    fakeXhr(patch);
    await owl.loadAndRunPatchOnDevice('p1');
    expect(sentMessages().filter(m => m[3] === UPLOAD)).toEqual(uploadMessages(Array.from(patch)));
  });

  it('refuses a build that is not available, and sends nothing', async () => {
    await connectDevice();
    vi.stubGlobal('XMLHttpRequest', class {
      open() {}
      send() { this.status = 404; this.onload({}); }
    });
    await expect(owl.storePatchInDeviceSlot('p1', 5)).rejects.toThrow(/not available/);
    expect(sysex(UPLOAD)).toEqual([]);
    expect(sysex(STORE)).toEqual([]);
  });

  it('fails with what the device recorded when it refuses the patch', async () => {
    await connectDevice();
    fakeXhr(new Uint8Array(100).fill(1));
    await expect(owl.storePatchInDeviceSlot('p1', 5)).rejects.toThrow('Error 0x0001 Invalid patch magic');
    expect(device.patches.size).toBe(0);
    expect(actions.owlDispatchProgramError).toHaveBeenCalledWith('Error 0x0001 Invalid patch magic', 'i1');
  });

  it('fails a run the device has no program for', async () => {
    await connectDevice();
    fakeXhr(new Uint8Array(100).fill(1));
    await expect(owl.loadAndRunPatchOnDevice('p1')).rejects.toThrow('Error 0x0001 No program to run');
  });
});

describe('patch slots', () => {
  it('has one range, 1 to 39', () => {
    expect([MIN_PATCH_SLOT, MAX_PATCH_SLOT]).toEqual([1, 39]);
  });

  it.each([MIN_PATCH_SLOT, 20, MAX_PATCH_SLOT])('stores in slot %i', async slot => {
    await connectDevice();
    fakeXhr(makePatch());
    await owl.storePatchInDeviceSlot('p1', slot);
    expect(device.errors).toEqual([]);
    expect([...device.patches.keys()]).toEqual([slot]);
  });

  it.each([
    ['0', 0], ['40', 40], ['41', 41], ['-1', -1], ['1.5', 1.5], ['NaN', NaN], ['Infinity', Infinity],
    ['a string', '5'], ['undefined', undefined], ['null', null]
  ])('rejects slot %s and sends nothing', async (_, slot) => {
    await connectDevice();
    fakeXhr(makePatch());
    await expect(owl.storePatchInDeviceSlot('p1', slot)).rejects.toThrow(/whole number from 1 to 39/);
    expect(output.send).not.toHaveBeenCalled();
    expect(XMLHttpRequest.urls).toEqual([]);
  });
});

describe('limits', () => {
  const first = size => [0xF0, 0x7D, 0x52, UPLOAD, ...encodeInt(0), ...encodeInt(size), 0xF7];
  const fakeBuild = body => vi.stubGlobal('XMLHttpRequest', class {
    open() {}
    send() { this.status = 200; this.response = Uint8Array.from(body).buffer; this.onload({}); }
  });

  it('has the limits of the device', () => {
    expect([MAX_PATCH_SIZE, MAX_RESOURCE_SIZE, MAX_RESOURCES]).toEqual([512 * 1024, 1024 * 1024, 12]);
  });

  it('refuses a resource over 1 MiB, names the limit and sends nothing', async () => {
    await connectDevice();
    await expect(owl.storeResourceOnDevice(resourceFile('big.bin', new Array(MAX_RESOURCE_SIZE + 1).fill(1))))
      .rejects.toThrow(/1048577 bytes.*1024 KiB/);
    expect(output.send).not.toHaveBeenCalled();
  });

  it('refuses a patch over the largest size a device accepts, for store and for run, and sends nothing', async () => {
    await connectDevice();
    fakeBuild(first(MAX_PATCH_SIZE + 1));
    await expect(owl.storePatchInDeviceSlot('p1', 5)).rejects.toThrow(/524289 bytes.*512 KiB/);
    await expect(owl.loadAndRunPatchOnDevice('p1')).rejects.toThrow(/512 KiB/);
    expect(output.send).not.toHaveBeenCalled();
  });

  it('leaves a patch the device may refuse to the device', async () => {
    await connectDevice();
    const patch = makePatch('Tone', 200 * 1024);
    fakeXhr(patch);
    await expect(owl.storePatchInDeviceSlot('p1', 5)).rejects.toThrow('Error 0x0001 Patch too big');
  });

  it('refuses a new resource when the device lists 12, and takes one that replaces a listed name', () => {
    const resources = Array.from({ length: 12 }, (_, i) => ({ name: `r${i}`, slot: 40 + i }));
    expect(owl.resourceCountError(resources, 'new')).toMatch(/12 resources/);
    expect(owl.resourceCountError(resources, 'r3')).toBeNull();
    expect(owl.resourceCountError(resources.slice(1), 'new')).toBeNull();
  });

  it('shows a dialog and sends nothing from the action when 12 resources are listed', async () => {
    await connectDevice();
    const { default: storeResourceOnDevice } = await import('../src/actions/storeResourceOnDevice');
    const resources = Array.from({ length: 12 }, (_, i) => ({ name: `r${i}`, slot: 40 + i }));
    const dispatch = vi.fn(a => a);
    await storeResourceOnDevice(resourceFile('new.wav', pattern(10)))(dispatch, () => ({ owlState: { resources } }));
    expect(output.send).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('a device on another MIDI channel', () => {
  const CHANNEL_5 = 4;
  const controlChanges = () => sentMessages().filter(m => m[0] >> 4 === 0xB);

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is found by asking on each channel, and answers the requests that follow', async () => {
    await connectDevice({ channel: CHANNEL_5 });
    expect(actions.owlDispatchFirmWareVersion).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500 + 300 * 5);
    expect(actions.owlDispatchFirmWareVersion).toHaveBeenCalledWith('Genius v22.6.0', 'i1');
    expect(actions.owlDispatchNoReply).not.toHaveBeenCalled();
    expect(controlChanges().map(m => m[0] & 0x0F)).toEqual([1, 2, 3, 4, 4]);

    output.send.mockClear();
    owl.requestDevicePresets();
    owl.setParameter({ id: 8, value: 3 });
    owl.setDeviceActivePresetSlot(7);
    owl.sendNoteOn(60, 100);
    expect(sentMessages()).toContainEqual([0xB4, 67, 1]);
    expect(sentMessages()).toContainEqual([0xC4, 7]);
    expect(sentMessages()).toContainEqual([0x94, 60, 100]);
    expect(sentMessages().filter(m => m[0] >> 4 === 0xB && (m[0] & 0x0F) !== 4)).toEqual([]);
    expect(device.controlChanges).toContain(1);
  });

  it('stays on channel 1 for an omni device, which answers at once', async () => {
    await connectDevice();
    owl.requestDevicePresets();
    await vi.advanceTimersByTimeAsync(5000);
    expect(controlChanges().every(m => (m[0] & 0x0F) === 0)).toBe(true);
    expect(actions.owlDispatchNoReply).not.toHaveBeenCalled();
  });

  it('reports a device that answers on no channel, and goes back to channel 1', async () => {
    await connectDevice({ channel: 99 });
    await vi.advanceTimersByTimeAsync(1500 + 300 * 16);
    expect(actions.owlDispatchNoReply).toHaveBeenCalledTimes(1);
    expect(actions.owlDispatchNoReply).toHaveBeenCalledWith('i1');
    expect(controlChanges().map(m => m[0] & 0x0F)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    output.send.mockClear();
    owl.sendControlChange(7, 9);
    expect(sentMessages()).toEqual([[0xB0, 7, 9]]);
  });

  it('stops searching when the device is disconnected', async () => {
    await connectDevice({ channel: CHANNEL_5 });
    owl.disconnect();
    await vi.advanceTimersByTimeAsync(10000);
    expect(controlChanges()).toEqual([]);
    expect(actions.owlDispatchNoReply).not.toHaveBeenCalled();
  });
});

const DEVICE_ERRORS = [
  'Invalid SysEx package', 'SysEx too big', 'SysEx package out of sequence', 'SysEx package too big',
  'Invalid SysEx size', 'Missing checksum', 'Invalid SysEx checksum', 'Invalid STORE command', 'Invalid STORE slot',
  'Patch too small', 'Invalid patch magic', 'Patch too big', 'Invalid SAVE command', 'Invalid SAVE name',
  'Resource too big', 'No program to run', 'Invalid FLASH ERASE command', 'SysEx buffer overflow'
];

describe('what the device answers after a transfer', () => {
  const operations = [
    ['store', () => { fakeXhr(makePatch()); return owl.storePatchInDeviceSlot('p1', 5); }],
    ['run', () => { fakeXhr(makePatch()); return owl.loadAndRunPatchOnDevice('p1'); }],
    ['save', () => owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)))]
  ];

  describe.each(operations)('%s', (_, operate) => {
    it.each(DEVICE_ERRORS)('fails with the device message "%s"', async message => {
      await connectDevice({ failWith: message });
      await expect(operate()).rejects.toThrow(`Error 0x0001 ${message}`);
    });

    it('completes on a normal stats reply', async () => {
      await connectDevice();
      await expect(operate()).resolves.toBeUndefined();
      expect(device.errors).toEqual([]);
    });

    it('asks for the program stats after the last message and the command, not before', async () => {
      await connectDevice();
      await operate();
      const sent = output.send.mock.calls.map(c => Array.from(c[0]));
      const last = sent.map(m => m[0] === 0xF0 ? m[3] : m[2]);
      const command = last.findIndex(c => c === STORE || c === SAVE || c === RUN);
      expect(last.slice(command + 1)).toContain(0x24);
      expect(last.slice(0, command)).not.toContain(0x24);
    });
  });

  describe('a device that answers late', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('keeps asking until the device is finished, and completes then', async () => {
      await connectDevice({ busyMs: 3000 });
      let done = false;
      const result = owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30))).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(2900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(700);
      await result;
      expect(done).toBe(true);
      expect(device.resources.has('a.wav')).toBe(true);
    });

    it('fails with the device message when the error comes late', async () => {
      await connectDevice({ busyMs: 3000, failWith: 'Resource too big' });
      const result = expect(owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)))).rejects.toThrow('Error 0x0001 Resource too big');
      await vi.advanceTimersByTimeAsync(4000);
      await result;
    });

    it('stops waiting after the time limit and says the transfer is not confirmed', async () => {
      await connectDevice({ busyMs: 60000 });
      const result = expect(owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)))).rejects.toThrow(/did not confirm within 5 seconds/);
      await vi.advanceTimersByTimeAsync(6000);
      await result;
    });

    it('fails when the device is disconnected while it waits', async () => {
      await connectDevice({ busyMs: 60000 });
      const result = expect(owl.storeResourceOnDevice(resourceFile('a.wav', pattern(30)))).rejects.toThrow(/disconnected/);
      await vi.advanceTimersByTimeAsync(1000);
      owl.disconnect();
      await result;
    });
  });
});
