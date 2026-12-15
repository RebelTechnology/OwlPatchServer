import React from 'react';
import { describe, it, expect, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('actions', () => ({ prepareDeviceBuild: vi.fn() }));

import { BuildStatus, BuildStatusView } from './BuildStatus';
import { setOwl3Detection } from 'lib/devicePlatform';
// These tests are of the OWL3 detection, which is off in the app for now (lib/devicePlatform.js).
beforeAll(() => setOwl3Detection(true));
afterAll(() => setOwl3Detection(false));

afterEach(cleanup);

const owl3 = { isConnected: true, targetId: 'a', connections: [{ id: 'a', name: 'OWL-MIDI-1' }], firmWareVersion: 'Genius v24.1' };
const props = extra => ({ patch: { _id: 'p1' }, owlState: owl3, loggedIn: true, deviceBuild: {}, prepareDeviceBuild: vi.fn(() => Promise.resolve()), ...extra });

describe('BuildStatus', () => {
  it('starts the compile for a signed-in user with an OWL3 device and shows that it is compiling', () => {
    const p = props({ deviceBuild: { 'p1:OWL3': { state: 'compiling', detail: 'compiling' } } });
    const { container } = render(<BuildStatus {...p} />);
    expect(container.querySelector('.build-status.compiling').textContent).toContain('Compiling this patch for OWL3');
  });

  it('requests the build once when there is no entry yet', () => {
    const p = props();
    render(<BuildStatus {...p} />);
    expect(p.prepareDeviceBuild).toHaveBeenCalledTimes(1);
    expect(p.prepareDeviceBuild.mock.calls[0][1]).toBe('OWL3');
  });

  it('never queues for an anonymous user and shows nothing', () => {
    const p = props({ loggedIn: false });
    const { container } = render(<BuildStatus {...p} />);
    expect(p.prepareDeviceBuild).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
  });

  it('does nothing when the patch has an OWL3 build, or for an OWL2 device', () => {
    const a = props({ patch: { _id: 'p1', builds: { OWL3: {} } } });
    const b = props({ owlState: { ...owl3, firmWareVersion: 'OWL Modular v21.2' } });
    render(<BuildStatus {...a} />);
    render(<BuildStatus {...b} />);
    expect(a.prepareDeviceBuild).not.toHaveBeenCalled();
    expect(b.prepareDeviceBuild).not.toHaveBeenCalled();
  });
});

describe('BuildStatusView', () => {
  it('shows the failure', () => {
    const { container } = render(<BuildStatusView platform="OWL3" entry={{ state: 'failed', message: 'error: nope' }} />);
    expect(container.querySelector('.build-status.failed').textContent).toContain('error: nope');
  });
});
