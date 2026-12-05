import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lib/buildQueue', () => ({ waitForBuild: vi.fn() }));

import { waitForBuild } from 'lib/buildQueue';
import prepareDeviceBuild from './prepareDeviceBuild';

const run = (patch, platform, loggedIn = true) => {
  const dispatched = [];
  const promise = prepareDeviceBuild(patch, platform)(a => dispatched.push(a), () => ({ currentUser: { loggedIn } }));
  return { promise, dispatched };
};

beforeEach(() => { waitForBuild.mockReset(); });

describe('prepareDeviceBuild', () => {
  it('does nothing for OWL2, for a patch that has the build, or for an anonymous user', async () => {
    await run({ _id: 'a' }, 'OWL2').promise;
    await run({ _id: 'a', builds: { OWL3: {} } }, 'OWL3').promise;
    const anonymous = run({ _id: 'a' }, 'OWL3', false);
    await anonymous.promise;
    expect(waitForBuild).not.toHaveBeenCalled();
    expect(anonymous.dispatched).toEqual([]);
  });

  it('shows compiling, then ready', async () => {
    waitForBuild.mockImplementation((id, platform, o) => { const { onState } = o; onState({ state: 'compiling' }); return Promise.resolve(); });
    const { promise, dispatched } = run({ _id: 'b' }, 'OWL3');
    await promise;
    expect(dispatched.map(d => d.state)).toEqual(['compiling', 'compiling', 'ready']);
    expect(dispatched[1].detail).toBe('compiling');
  });

  it('records a failed compile and rejects', async () => {
    waitForBuild.mockRejectedValue(Object.assign(new Error('boom'), { code: 'failed' }));
    const { promise, dispatched } = run({ _id: 'c' }, 'OWL3');
    await expect(promise).rejects.toThrow('boom');
    expect(dispatched[dispatched.length - 1]).toMatchObject({ state: 'failed', message: 'boom' });
  });
});
