// Web MIDI for the Play tab: forwards the messages of every MIDI input to the emulated patch, and note,
// pitch bend and control change messages to the connected device too. The Play tab keyboard subscribes
// with `subscribeMidiInput` to show the notes and move the wheels.
// Sysex is not requested; the device connection (lib/midiClient) owns that.
export function midiIsAvailable() {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

const listeners = new Set();
// `fn(status, data1, data2)` is called for each message forwarded from a controller. Returns a function that stops it.
export function subscribeMidiInput(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// Whether the message goes to the connected device: notes, pitch bend and control change.
export function isDeviceMessage(status) {
  const type = status & 0xF0;
  return type === 0x80 || type === 0x90 || type === 0xB0 || type === 0xE0;
}

// Resolves to { inputs, outputs, close } once the browser grants access. `getInstance` returns the
// current webAudio patch instance (or null), so the patch can start after MIDI is enabled.
// `options.isDevicePort(input)` tells the connected OWL device's own ports, which are not read as controllers,
// so nothing the device sends loops back. `options.sendToDevice(status, d1, d2)` sends to the connected device
// (and does nothing when there is none).
export function enableMidi(getInstance, options = {}) {
  const { isDevicePort, sendToDevice } = options;
  if (!midiIsAvailable()) return Promise.reject(new Error('Web MIDI is not available in this browser'));
  return navigator.requestMIDIAccess({ sysex: false }).then(access => {
    const handler = e => {
      const d = e.data;
      // Realtime messages (clock etc.) are not for the patch.
      if (!d || d.length < 1 || d[0] >= 0xF0) return;
      if (isDevicePort && isDevicePort(e.target)) return;
      const status = d[0], d1 = d[1] || 0, d2 = d[2] || 0;
      const instance = getInstance();
      instance && instance.processMidi(status, d1, d2);
      if (sendToDevice && isDeviceMessage(status)) sendToDevice(status, d1, d2);
      listeners.forEach(fn => fn(status, d1, d2));
    };
    const attach = () => access.inputs.forEach(input => { input.onmidimessage = handler; });
    attach();
    access.onstatechange = attach;
    return {
      inputs: Array.from(access.inputs.values()),
      outputs: Array.from(access.outputs.values()),
      close() {
        access.onstatechange = null;
        access.inputs.forEach(input => { input.onmidimessage = null; });
      }
    };
  });
}
