import { describe, it, expect, beforeEach, vi } from 'vitest';

const owl = vi.hoisted(() => ({
  detectDevices: vi.fn(),
  connect: vi.fn(),
  pollStatus: vi.fn(),
  requestDevicePresets: vi.fn()
}));
vi.mock('lib/owlCmd', () => owl);
vi.mock('./newDialog', () => ({ default: dialog => ({ type: 'DIALOG', dialog }) }));

import connectToOwl from './connectToOwl';
import owlState from 'reducers/owlState';

const connection = name => ({ isConnected: true, connectionId: 'id-' + name, connectionName: name, midiInputs: [], midiOutputs: [] });

// Runs the thunk against the real reducer, and lists the actions it dispatched.
const run = async (...args) => {
  const dispatched = [];
  let state = owlState(undefined, { type: '@@INIT' });
  const dispatch = a => { dispatched.push(a); state = owlState(state, a); };
  await connectToOwl(...args)(dispatch);
  return { dispatched, state };
};

beforeEach(() => {
  vi.clearAllMocks();
  owl.connect.mockImplementation(name => Promise.resolve(connection(name || 'OWL-MIDI-1')));
});

describe('connectToOwl', () => {
  it('connects at once when one device is detected', async () => {
    owl.detectDevices.mockResolvedValue(['OWL-MIDI-1']);
    const { state } = await run();
    expect(owl.connect).toHaveBeenCalledTimes(1);
    expect(owl.connect).toHaveBeenCalledWith();
    expect(state.isConnected).toBe(true);
    expect(state.deviceChoice).toBeNull();
  });

  it('asks which device and connects none before the choice, when several are detected', async () => {
    owl.detectDevices.mockResolvedValue(['OWL-MIDI-1', 'OWL-MIDI-2']);
    const { state } = await run();
    expect(owl.connect).not.toHaveBeenCalled();
    expect(state.isConnected).toBe(false);
    expect(state.isRequesting).toBe(false);
    expect(state.deviceChoice).toEqual(['OWL-MIDI-1', 'OWL-MIDI-2']);
  });

  it('connects the chosen device by name, without detecting again, and ends the question', async () => {
    owl.detectDevices.mockResolvedValue(['OWL-MIDI-1', 'OWL-MIDI-2']);
    expect((await run()).state.deviceChoice).not.toBeNull();
    owl.detectDevices.mockClear();
    const { state } = await run('OWL-MIDI-2');
    expect(owl.detectDevices).not.toHaveBeenCalled();
    expect(owl.connect).toHaveBeenCalledWith('OWL-MIDI-2');
    expect(state.connections.map(c => c.name)).toEqual(['OWL-MIDI-2']);
  });

  it('reports a failure to detect or to connect', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    owl.detectDevices.mockRejectedValue(new Error('no midi'));
    const { dispatched, state } = await run();
    expect(state.isConnected).toBe(false);
    expect(dispatched.some(a => a.type === 'DIALOG')).toBe(true);
  });
});
