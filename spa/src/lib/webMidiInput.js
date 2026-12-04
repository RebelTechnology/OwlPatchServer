// Web MIDI for the Play tab: forwards the messages of every MIDI input to the emulated patch.
// Sysex is not requested; the device connection (lib/midiClient) owns that.
export function midiIsAvailable() {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

// Resolves to { inputs, outputs, close } once the browser grants access. `getInstance` returns the
// current webAudio patch instance (or null), so the patch can start after MIDI is enabled.
export function enableMidi(getInstance) {
  if (!midiIsAvailable()) return Promise.reject(new Error('Web MIDI is not available in this browser'));
  return navigator.requestMIDIAccess({ sysex: false }).then(access => {
    const handler = e => {
      const d = e.data;
      const instance = getInstance();
      // Realtime messages (clock etc.) are not for the patch.
      if (!instance || !d || d.length < 1 || d[0] >= 0xF0) return;
      instance.processMidi(d[0], d[1] || 0, d[2] || 0);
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
