// Tone generator for the on-screen keyboard's Sine and Saw modes. Plays one
// oscillator per held note into a Web Audio target node (the emulator patch
// input). The audio context and target are injected so tests can fake them.

export const TONE_WAVEFORMS = { sine: 'sine', saw: 'sawtooth' };

const GAIN = 0.2;
const RELEASE_SECONDS = 0.03;

// Pitch bend as in MIDI: 14 bits, centre 8192, and the full wheel bends by two semitones.
export const PITCH_BEND_CENTRE = 8192;
export const PITCH_BEND_RANGE_SEMITONES = 2;
export const bendCents = value => (
  ((Number(value) - PITCH_BEND_CENTRE) / PITCH_BEND_CENTRE) * PITCH_BEND_RANGE_SEMITONES * 100
);

export const noteFrequency = note => 440 * Math.pow(2, (note - 69) / 12);

export const createKeyTone = (audioContext, target, waveform = 'sine') => {
  const voices = new Map();
  let bend = 0;

  const applyBend = osc => {
    if(osc.detune){
      osc.detune.value = bend;
    }
  };

  const noteOn = note => {
    if(voices.has(note)){
      return;
    }
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = waveform;
    osc.frequency.value = noteFrequency(note);
    applyBend(osc);
    gain.gain.value = GAIN;
    osc.connect(gain);
    gain.connect(target);
    osc.start();
    voices.set(note, { osc, gain });
  };

  const noteOff = note => {
    const voice = voices.get(note);
    if(!voice){
      return;
    }
    voices.delete(note);
    const { osc, gain } = voice;
    const now = audioContext.currentTime || 0;
    gain.gain.setValueAtTime && gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime && gain.gain.linearRampToValueAtTime(0, now + RELEASE_SECONDS);
    osc.stop(now + RELEASE_SECONDS);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  };

  // Bends every sounding note, and the ones played after, by the pitch bend wheel value (0 to 16383).
  const setPitchBend = value => {
    bend = bendCents(value);
    voices.forEach(({ osc }) => applyBend(osc));
  };

  const allOff = () => Array.from(voices.keys()).forEach(noteOff);

  return { noteOn, noteOff, allOff, setPitchBend, waveform };
};
