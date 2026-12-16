// A simulated OWL device for the loader tests. It follows the device side of docs/device-loader-interface.md
// (OpenWare Source/FirmwareLoader.hpp, MidiHandler.cpp, sysex.c), with its own decoder and CRC-32, so that a
// loader which breaks the definition is refused as the device would refuse it.

export const MAX_MESSAGE_SIZE = 256;
export const PATCH_MAGIC = [0xDE, 0xC0, 0xDA, 0xDA];
export const PROGRAM_HEADER_SIZE = 52;
export const MAX_NUMBER_OF_PATCHES = 40;
export const MAX_RESOURCE_SIZE = 1024 * 1024;
export const MAX_PROGRAM_SIZE = 144 * 1024;

const CMD = {
  PRESET_NAME: 0x01, CONFIGURATION: 0x03, RESOURCE_NAME: 0x04, FIRMWARE_VERSION: 0x20, UPLOAD: 0x10, STORE: 0x11, RUN: 0x12, ERASE: 0x14,
  SETTINGS_RESET: 0x15, SETTINGS_STORE: 0x16, RESET: 0x7D, SAVE: 0x17, SEND: 0x18,
  PROGRAM_STATS: 0x24, PROGRAM_ERROR: 0x30
};

// What the device reports when it is asked for its configuration (OpenWare MidiController.cpp SendSettingsTask), as
// the firmware holds it by default. Anything else it can be set to is kept in `applied` and never reported.
export const DEFAULT_SETTINGS = {
  FS: 48000, BD: 24, DF: 0, BS: 64, BY: 0, SW: 0, PC: 1, BL: 0, IO: -2048, IS: -4096, OO: 2048, OS: -4096
};
// Which codec settings each codec chip implements (OpenWare Source/Codec.cpp and the chip drivers).
export const CODEC_CHIPS = {
  cs4271: ['BY', 'OG', 'HP'],
  pcm3168a: ['IG', 'OG', 'HP'],
  wm8731: ['BY', 'IG', 'OG', 'HP'],
  none: []
};

// encodeSysexData of the host, written again from the definition: groups of up to 7 bytes after a header byte.
export function encode7bit(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 7) {
    const group = bytes.slice(i, i + 7);
    out.push(group.reduce((h, b, k) => h | ((b >> 7) << k), 0), ...group.map(b => b & 0x7F));
  }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 0xFF];
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// sysex_to_data: the header byte of each group of 8 holds the top bits of the 7 bytes after it.
export function decode7bit(encoded) {
  const out = [];
  for (let i = 0; i < encoded.length; i += 8) {
    const header = encoded[i];
    for (let k = 0; k < 7 && i + 1 + k < encoded.length; k++)
      out.push(encoded[i + 1 + k] | (((header >> k) & 1) << 7));
  }
  return out;
}

export function decodeInt(bytes) {
  const [msb, a, b, c, d] = bytes;
  return (((msb & 1) << 7 | a) * 0x1000000) + ((((msb >> 1) & 1) << 7 | b) << 16) +
    ((((msb >> 2) & 1) << 7 | c) << 8) + (((msb >> 3) & 1) << 7 | d);
}

export function encodeInt(x) {
  return [
    ((x >>> 31) & 1) | (((x >>> 23) & 1) << 1) | (((x >>> 15) & 1) << 2) | (((x >>> 7) & 1) << 3),
    (x >>> 24) & 0x7F, (x >>> 16) & 0x7F, (x >>> 8) & 0x7F, x & 0x7F
  ];
}

export class SimulatedDevice {
  // reply(message): called with each message the device sends back to the host.
  // channel: the MIDI input channel (0 to 15) the device listens on for control and program changes; omni when
  // null, as a new device is.
  //
  // busyMs: after a store, save, run or erase the device does not answer requests for this long, as a device
  // that writes flash in the background. failWith: a message the device records when it is asked to store,
  // save or run, instead of doing it, for the messages the host cannot cause.
  //
  // firmware: what the device reports as its firmware version, whose product decides nothing here. chip: the
  // codec chip (a key of CODEC_CHIPS); a codec setting its chip does not implement is received and ignored, as
  // the firmware ignores it. settings: reported settings that differ from DEFAULT_SETTINGS.
  constructor({ capacity = MAX_RESOURCE_SIZE, reply = () => {}, channel = null, busyMs = 0, failWith = null,
    firmware = 'Genius v22.6.0', chip = 'cs4271', settings = {} } = {}) {
    this.firmware = firmware;
    this.chip = chip;
    this.defaults = { ...DEFAULT_SETTINGS, ...settings };
    this.settings = { ...this.defaults };
    this.applied = {};
    this.storedSettings = null;
    this.settingsResets = 0;
    this.busyMs = busyMs;
    this.failWith = failWith;
    this.busy = false;
    this.pending = [];
    this.capacity = capacity;
    this.reply = reply;
    this.channel = channel;
    this.errors = [];
    this.patches = new Map();
    this.resources = new Map();
    this.erased = [];
    this.running = null;
    this.received = [];
    this.controlChanges = [];
    this.clear();
    this.packageIndex = 0;
    this.error = null;
  }

  clear() {
    this.size = 0;
    this.data = [];
    this.crc = 0;
    this.ready = false;
  }

  // The first error stays until a new upload starts.
  setError(message) {
    if (!this.error) this.error = message;
    this.errors.push(message);
    return false;
  }

  // One complete MIDI message as the host sends it to the output port.
  receive(message) {
    const bytes = Array.from(message);
    this.received.push(bytes);
    if (bytes[0] !== 0xF0) return;
    if (bytes[bytes.length - 1] !== 0xF7 || bytes.slice(1, -1).some(b => b > 0x7F)) {
      this.setError('Invalid SysEx Message');
      return;
    }
    if (bytes.length > MAX_MESSAGE_SIZE) {
      this.setError('SysEx buffer overflow');
      return;
    }
    const data = bytes.slice(1, -1);
    if (data.length < 3 || data[0] !== 0x7D) return;
    const payload = data.slice(3);
    switch (data[2]) {
      case CMD.UPLOAD: this.upload(payload); break;
      case CMD.STORE: this.command(() => this.store(payload)); break;
      case CMD.SAVE: this.command(() => this.save(payload)); break;
      case CMD.RUN: this.command(() => this.run()); break;
      case CMD.ERASE: this.command(() => this.erase(payload)); break;
      case CMD.RESET: this.command(() => {}); break;
      case CMD.CONFIGURATION: this.configure(payload); break;
      case CMD.SETTINGS_RESET: this.command(() => this.resetSettings()); break;
      case CMD.SETTINGS_STORE: this.command(() => { this.storedSettings = { settings: { ...this.settings }, applied: { ...this.applied } }; }); break;
      case CMD.SEND: this.send(payload); break;
      default: this.setError('Invalid SysEx Message');
    }
  }

  // A command that acts on an upload or on flash: it is refused with failWith when that is set, and the device
  // is busy for busyMs afterwards.
  command(act) {
    if (this.busyMs > 0) {
      this.busy = true;
      this.pending = this.pending || [];
      setTimeout(() => {
        this.busy = false;
        const changes = this.pending;
        this.pending = [];
        changes.forEach(change => change());
      }, this.busyMs);
    }
    if (this.failWith) {
      this.setError(this.failWith);
      this.clear();
    } else {
      act();
    }
  }

  // A change to what the device lists: applied when it has finished writing flash.
  commit(change) {
    if (this.busy) this.pending.push(change);
    else change();
  }

  // A control change that requests settings (controller 67). The device ignores it on another channel than its
  // own. 24 asks for the program stats, which carry a recorded error; 20 for the firmware version.
  receiveControlChange(bytes) {
    if (bytes[0] >> 4 !== 0xB || bytes[1] !== 67) return;
    if (this.channel !== null && (bytes[0] & 0x0F) !== this.channel) return;
    // while it writes flash the device answers lists from what it has so far, and no stats
    if (this.busy && bytes[2] === CMD.PROGRAM_STATS) return;
    this.controlChanges.push(bytes[2]);
    const text = s => Array.from(s, ch => ch.charCodeAt(0));
    switch (bytes[2]) {
      case CMD.PROGRAM_STATS:
        if (this.error)
          this.reply([0xF0, 0x7D, 0x20, CMD.PROGRAM_ERROR, ...text('Error 0x0001 ' + this.error), 0xF7]);
        else
          this.reply([0xF0, 0x7D, 0x20, CMD.PROGRAM_STATS, ...text('Memory: 1234'), 0xF7]);
        break;
      case CMD.FIRMWARE_VERSION:
        this.reply([0xF0, 0x7D, 0x20, CMD.FIRMWARE_VERSION, ...text(this.firmware), 0xF7]);
        break;
      case CMD.CONFIGURATION:
        Object.entries(this.settings).forEach(([name, value]) =>
          this.reply([0xF0, 0x7D, 0x20, CMD.CONFIGURATION, ...text(name + (value | 0).toString(16)), 0xF7]));
        break;
      case CMD.PRESET_NAME:
        this.patches.forEach((p, slot) => this.reply(this.listing(CMD.PRESET_NAME, slot, p.name, p.data)));
        break;
      case CMD.RESOURCE_NAME:
        [...this.resources].forEach(([name, data], i) => this.reply(this.listing(CMD.RESOURCE_NAME, 40 + i, name, data)));
        break;
    }
  }

  // A configuration message from the host: two characters of name, the value in hexadecimal (strtol). Reported
  // settings are kept in `settings`, the others in `applied`. The input channel moves the channel the device
  // listens on.
  configure(payload) {
    if (payload.length < 3) return;
    const name = String.fromCharCode(payload[0], payload[1]);
    const digits = String.fromCharCode(...payload.slice(2));
    if (!/^-?[0-9a-f]+$/i.test(digits)) return this.setError('Invalid SysEx Message');
    const value = parseInt(digits, 16);
    const codec = ['BY', 'IG', 'OG', 'HP'];
    if (codec.includes(name) && !CODEC_CHIPS[this.chip].includes(name)) {
      this.ignored = [...(this.ignored || []), name];
      return;
    }
    if (name === 'MI') this.channel = value < 0 ? null : Math.min(15, value);
    if (name in this.settings) this.settings[name] = value;
    else this.applied[name] = value;
  }

  resetSettings() {
    this.settings = { ...this.defaults };
    this.applied = {};
    this.channel = null;
    this.settingsResets++;
  }

  // The messages of an upload from the device (command 18, the slot): the size, the data in groups of 203 bytes in
  // 7-bit encoding, the CRC-32. A slot with nothing in it records an error and sends nothing.
  send(payload) {
    const slot = payload.length === 5 ? decodeInt(payload) : -1;
    let data;
    if (slot >= 1 && slot < MAX_NUMBER_OF_PATCHES) data = this.patches.has(slot) ? this.patches.get(slot).data : undefined;
    else if (slot >= MAX_NUMBER_OF_PATCHES) data = [...this.resources.values()][slot - MAX_NUMBER_OF_PATCHES];
    if (!data) return this.setError('Invalid SEND command');

    const head = index => [0xF0, 0x7D, 0x20, CMD.UPLOAD, ...encodeInt(index)];
    let index = 0;
    this.reply([...head(index++), ...encodeInt(data.length), 0xF7]);
    for (let at = 0; at < data.length; at += 203)
      this.reply([...head(index++), ...encode7bit(Array.from(data.slice(at, at + 203))), 0xF7]);
    this.reply([...head(index), ...encodeInt(crc32(data)), 0xF7]);
  }

  // A name list reply: slot, name, 0, size, checksum.
  listing(command, slot, name, data) {
    return [0xF0, 0x7D, 0x20, command, slot, ...Array.from(name, ch => ch.charCodeAt(0)), 0,
      ...encodeInt(data.length), ...encodeInt(crc32(data)), 0xF7];
  }

  upload(payload) {
    // payload: index (5 bytes), then what the package carries
    if (payload.length <= 5) return this.setError('Invalid SysEx package');
    const index = decodeInt(payload.slice(0, 5));
    const rest = payload.slice(5);
    if (index === 0) return this.begin(payload);
    if (this.packageIndex !== index) return this.setError('SysEx package out of sequence');
    if (this.data.length < this.size) return this.receiveData(rest);
    if (this.data.length === this.size) return this.finish(rest);
    return this.setError('Invalid SysEx size');
  }

  begin(payload) {
    this.clear();
    this.error = null;
    // the first package needs 13 bytes between F0 and F7: three header bytes, the index and the size
    if (payload.length + 3 < 13) return this.setError('Invalid SysEx package');
    this.size = decodeInt(payload.slice(5, 10));
    if (this.size > this.capacity) return this.setError('SysEx too big');
    this.packageIndex = 1;
    return true;
  }

  receiveData(encoded) {
    const decoded = decode7bit(encoded);
    if (decoded.length > this.size - this.data.length) return this.setError('SysEx package too big');
    this.data.push(...decoded);
    this.packageIndex++;
    return true;
  }

  finish(rest) {
    if (rest.length < 5) return this.setError('Missing checksum');
    if (crc32(this.data) !== decodeInt(rest.slice(0, 5))) return this.setError('Invalid SysEx checksum');
    this.ready = true;
    return true;
  }

  store(payload) {
    if (this.ready && payload.length === 5) {
      const slot = decodeInt(payload);
      const name = String.fromCharCode(...this.data.slice(28, 52).filter(b => b !== 0));
      if (slot > MAX_NUMBER_OF_PATCHES) this.setError('Invalid STORE slot');
      else if (this.data.length < PROGRAM_HEADER_SIZE) this.setError('Patch too small');
      else if (PATCH_MAGIC.some((b, i) => this.data[i] !== b)) this.setError('Invalid patch magic');
      else if (this.data.length > MAX_PROGRAM_SIZE) this.setError('Patch too big');
      else {
        const data = this.data.slice();
        this.commit(() => this.patches.set(slot, { name, data }));
      }
    } else {
      this.setError('Invalid STORE command');
    }
    this.clear();
  }

  save(payload) {
    if (this.ready && payload.length > 1) {
      const end = payload.indexOf(0);
      const name = String.fromCharCode(...(end < 0 ? payload : payload.slice(0, end)).slice(0, 16));
      const len = Math.min(end < 0 ? payload.length : end, 16);
      if (len > 0 && len < 16) {
        if (this.data.length <= MAX_RESOURCE_SIZE) {
          const data = this.data.slice();
          this.commit(() => this.resources.set(name, data));
        }
        else this.setError('Resource too big');
      } else {
        this.setError('Invalid SAVE name');
      }
    } else {
      this.setError('Invalid SAVE command');
    }
    this.clear();
  }

  run() {
    if (this.ready && this.data.length >= PROGRAM_HEADER_SIZE && PATCH_MAGIC.every((b, i) => this.data[i] === b))
      this.running = this.data.slice();
    else
      this.setError('No program to run');
    this.clear();
  }

  erase(payload) {
    if (payload.length === 5) {
      const slot = decodeInt(payload);
      this.erased.push(slot);
      this.commit(() => {
        if (slot < MAX_NUMBER_OF_PATCHES) this.patches.delete(slot);
        else this.resources.delete([...this.resources.keys()][slot - MAX_NUMBER_OF_PATCHES]);
      });
    } else if (payload.length === 0) {
      this.erased.push('all');
      this.commit(() => { this.patches.clear(); this.resources.clear(); });
    } else {
      this.setError('Invalid FLASH ERASE command');
    }
  }
}

// A patch as the device takes it: the program header with the magic and a name, then some code.
export function makePatch(name = 'Test', codeSize = 100) {
  const bytes = new Array(PROGRAM_HEADER_SIZE + codeSize).fill(0);
  bytes.splice(0, 4, ...PATCH_MAGIC);
  for (let i = 0; i < name.length; i++) bytes[28 + i] = name.charCodeAt(i);
  for (let i = PROGRAM_HEADER_SIZE; i < bytes.length; i++) bytes[i] = (i * 37 + 11) & 0xFF;
  return Uint8Array.from(bytes);
}
