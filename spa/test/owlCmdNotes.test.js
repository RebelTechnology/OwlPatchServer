// @vitest-environment node
// owlCmd.sendNoteOn / sendNoteOff must send MIDI status 0x90 (note on) and 0x80 (note off).
import { describe, expect, it, vi, beforeEach } from 'vitest';

const sent = [];

vi.mock('../src/lib/midiClient', () => {
  class FakeOutput {}
  globalThis.MIDIOutput = FakeOutput;
  const output = new FakeOutput();
  output.send = (data, time) => sent.push([...data]);
  return { output };
});
vi.mock('../src/lib/openWareMidi', () => ({
  MIDI_SYSEX_MANUFACTURER: 0,
  MIDI_SYSEX_OMNI_DEVICE: 0,
  OpenWareMidiSysexCommand: {},
  OpenWareMidiControl: {},
  MIN_PATCH_SLOT: 1,
  MAX_PATCH_SLOT: 39,
  MAX_PATCH_SIZE: 512 * 1024,
  MAX_RESOURCE_SIZE: 1024 * 1024,
  MAX_RESOURCES: 12,
  isPatchSlot: () => true,
}));
vi.mock('actions', () => ({}));
vi.mock('constants', () => ({ API_END_POINT: '' }));

import { sendNoteOn, sendNoteOff } from '../src/lib/owlCmd';

describe('owlCmd note messages', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('sendNoteOn sends status 0x90', () => {
    sendNoteOn(60, 100);
    expect(sent).toEqual([[0x90, 60, 100]]);
  });

  it('sendNoteOff sends status 0x80', () => {
    sendNoteOff(60, 0);
    expect(sent).toEqual([[0x80, 60, 0]]);
  });
});
