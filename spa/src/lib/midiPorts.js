// The names of the MIDI input ports the browser sees right now, kept up to date as devices come and go.
// Sysex is not requested, so this needs no more permission than enabling MIDI on the Play tab.
// `onChange(names)` is called at once and on every change; the returned function stops watching.
export function watchMidiPortNames(onChange) {
  if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
    return () => {};
  }
  let access = null;
  let stopped = false;
  const update = () => {
    if (!stopped && access) {
      const names = [];
      access.inputs.forEach(input => { if (input.state !== 'disconnected') names.push(input.name); });
      onChange(names);
    }
  };
  navigator.requestMIDIAccess({ sysex: false }).then(a => {
    if (stopped) return;
    access = a;
    access.onstatechange = update;
    update();
  }, () => {});
  return () => {
    stopped = true;
    if (access) access.onstatechange = null;
  };
}
