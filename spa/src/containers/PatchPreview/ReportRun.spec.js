import React from 'react';
import { describe, it, expect, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
vi.mock('actions/deviceRuns', () => ({ postRun: vi.fn() }));

import { ReportRun, buildRun } from './ReportRun';
import { setOwl3Detection } from 'lib/devicePlatform';
// These tests are of the OWL3 detection, which is off in the app for now (lib/devicePlatform.js).
beforeAll(() => setOwl3Detection(true));
afterAll(() => setOwl3Detection(false));

afterEach(cleanup);

const patch = { _id: 'p1', builds: { OWL2: { compiler: 'OwlProgram v24.1' } } };
const owlState = {
  isConnected: true, targetId: 'b', firmWareVersion: 'OWL Modular v22', platform: null, usage: { cpu: 38, mem: 12345 },
  connections: [{ id: 'a', name: 'OWL-MIDI-1' }, { id: 'b', name: 'OWL-MIDI-2' }],
  // Load or Store was tried with p1 on b.
  triedPatchId: 'p1', triedTargetId: 'b'
};

describe('ReportRun', () => {
  it('is shown only after Load or Store was tried with this patch on the target device', () => {
    expect(render(<ReportRun patch={patch} owlState={{ ...owlState, triedPatchId: null, triedTargetId: null }} loggedIn />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<ReportRun patch={patch} owlState={{ ...owlState, triedPatchId: 'other' }} loggedIn />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<ReportRun patch={patch} owlState={{ ...owlState, triedTargetId: 'a' }} loggedIn />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<ReportRun patch={patch} owlState={owlState} loggedIn />).container.querySelector('.report-works')).not.toBe(null);
  });

  it('is shown to a signed-in user with a connected device only', () => {
    expect(render(<ReportRun patch={patch} owlState={owlState} loggedIn={false} />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<ReportRun patch={patch} owlState={{ ...owlState, isConnected: false }} loggedIn />).container.innerHTML).toBe('');
    cleanup();
    const { container } = render(<ReportRun patch={patch} owlState={owlState} loggedIn />);
    expect(container.querySelector('.report-works').textContent).toBe('Works');
    expect(container.querySelector('.report-fails').textContent).toBe('Fails');
    expect(container.querySelector('.report-run-note')).not.toBe(null);
  });

  it('reports the target device with CPU and memory from the device, and the note', async () => {
    const report = vi.fn(() => Promise.resolve({ ok: true }));
    const { container } = render(<ReportRun patch={patch} owlState={owlState} loggedIn report={report} />);
    fireEvent.change(container.querySelector('.report-run-note'), { target: { value: ' sounds good ' } });
    fireEvent.click(container.querySelector('.report-works'));
    expect(report).toHaveBeenCalledWith({
      patchId: 'p1', platform: 'OWL2', device: 'OWL-MIDI-2', firmware: 'OWL Modular v22', cpu: 38, mem: 12345,
      result: 'works', note: 'sounds good'
    });
    await waitFor(() => expect(container.querySelector('.report-run-message.ok')).not.toBe(null));
  });

  it('reports a failure, and shows the error when the report is refused', async () => {
    const report = vi.fn(() => Promise.resolve({ ok: false, message: 'Access denied.' }));
    const { container } = render(<ReportRun patch={patch} owlState={owlState} loggedIn report={report} />);
    fireEvent.click(container.querySelector('.report-fails'));
    expect(report.mock.calls[0][0].result).toBe('fails');
    await waitFor(() => expect(container.querySelector('.report-run-message.error').textContent).toBe('Access denied.'));
  });

  it('disables the buttons when the patch has no build for the device', () => {
    const { container } = render(<ReportRun patch={{ _id: 'p1', builds: {} }} owlState={owlState} loggedIn />);
    expect(container.querySelector('.report-works').disabled).toBe(true);
    expect(container.querySelector('.report-run-message').textContent).toContain('no OWL2 build');
  });
});

describe('buildRun', () => {
  it('leaves out what the device did not tell', () => {
    const run = buildRun(patch, { ...owlState, usage: null, firmWareVersion: null }, 'works', '');
    expect(run).toEqual({ patchId: 'p1', platform: 'OWL2', device: 'OWL-MIDI-2', result: 'works' });
  });

  it('uses the platform of the device', () => {
    expect(buildRun(patch, { ...owlState, platform: 'OWL3' }, 'works', '').platform).toBe('OWL3');
  });
});
