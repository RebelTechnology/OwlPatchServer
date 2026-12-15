import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { AUDIO_FILE_INPUTS, audioFileInput } from './audioInputs';

const audioDir = path.resolve(__dirname, '../../../public/audio');

describe('audio file inputs', () => {
  it('replaces synth with the four loops and keeps the other inputs', () => {
    const values = AUDIO_FILE_INPUTS.map(i => i.value);
    expect(values).not.toContain('synth');
    expect(values).toEqual(['gtr-jazz', 'rock-beat', 'synth-lead', 'synth-bass', 'electro-beat', 'techno-beat', 'white-noise']);
    expect(audioFileInput('synth-lead').label).toBe('Synth Lead');
    expect(audioFileInput('nope')).toBeUndefined();
  });

  it('has a file in public/audio for every input', () => {
    for (const i of AUDIO_FILE_INPUTS) {
      expect(fs.existsSync(path.join(audioDir, `${i.value}.${i.ext}`)), i.value).toBe(true);
    }
  });
});
