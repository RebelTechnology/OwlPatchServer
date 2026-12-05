// The audio files offered as inputs to the emulator. Each is a loop in spa/public/audio, rendered by
// tools/audio-loops/render.py (the four synthesised ones) or recorded (the others).
export const AUDIO_FILE_INPUTS = [
  { value: 'gtr-jazz', label: 'Jazz Guitar', ext: 'mp3', type: 'audio/mpeg' },
  { value: 'rock-beat', label: 'Rock Beat', ext: 'mp3', type: 'audio/mpeg' },
  { value: 'synth-lead', label: 'Synth Lead', ext: 'wav', type: 'audio/wav' },
  { value: 'synth-bass', label: 'Synth Bass', ext: 'wav', type: 'audio/wav' },
  { value: 'electro-beat', label: 'Electro Beat', ext: 'wav', type: 'audio/wav' },
  { value: 'techno-beat', label: 'Techno Beat', ext: 'wav', type: 'audio/wav' },
  { value: 'white-noise', label: 'White Noise', ext: 'mp3', type: 'audio/mpeg' },
];

export function audioFileInput(value) {
  return AUDIO_FILE_INPUTS.find(i => i.value === value);
}

// Every input the mini player steps through, in order: no input, the loops, then the microphone.
export const MINI_PLAYER_INPUTS = [
  { value: 'none', label: 'No input' },
  ...AUDIO_FILE_INPUTS.map(i => ({ value: i.value, label: i.label })),
  { value: 'mic', label: 'Microphone' },
];

// The input before (delta -1) or after (delta 1) value, going round.
export function neighbourInput(value, delta) {
  const i = Math.max(0, MINI_PLAYER_INPUTS.findIndex(x => x.value === value));
  const n = MINI_PLAYER_INPUTS.length;
  return MINI_PLAYER_INPUTS[(i + delta + n) % n].value;
}
