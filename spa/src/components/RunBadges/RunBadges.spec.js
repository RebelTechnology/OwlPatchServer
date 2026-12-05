import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { RunBadgesView, badgeText, changeText } from './RunBadges';

afterEach(cleanup);

const works = { result: 'works', device: 'OWL-MIDI-1', cpu: 38, mem: 10000, compiler: 'OwlProgram v24.1' };

describe('RunBadges', () => {
  it('shows nothing without runs', () => {
    expect(render(<RunBadgesView runs={[]} changes={[]} />).container.innerHTML).toBe('');
  });

  it('shows "Works on <device>, 38% CPU" with the compiler', () => {
    expect(badgeText(works)).toBe('Works on OWL-MIDI-1, 38% CPU');
    const { container } = render(<RunBadgesView runs={[works]} changes={[]} />);
    const badge = container.querySelector('.run-badge.works');
    expect(badge.textContent).toBe('Works on OWL-MIDI-1, 38% CPU (OwlProgram v24.1)');
    expect(container.querySelector('.run-note')).toBe(null);
  });

  it('shows a failure and a works run without CPU', () => {
    const { container } = render(<RunBadgesView runs={[{ ...works, result: 'fails', note: 'crackles' }, { ...works, device: 'B', cpu: undefined }]} />);
    const badges = container.querySelectorAll('.run-badge');
    expect(badges[0].textContent).toContain('Fails on OWL-MIDI-1');
    expect(badges[0].getAttribute('title')).toBe('crackles');
    expect(badges[1].querySelector('.run-badge-text').textContent).toBe('Works on B');
  });

  it('notes a rise in CPU after a compiler change', () => {
    const change = { device: 'OWL-MIDI-1', cpuDelta: 14, memDelta: null, rose: true,
      from: { ...works, compiler: 'OwlProgram v24.1' }, to: { ...works, cpu: 52, compiler: 'OwlProgram v24.2' } };
    expect(changeText(change)).toBe('On OWL-MIDI-1 CPU rose from 38% to 52% after the compiler changed from OwlProgram v24.1 to OwlProgram v24.2.');
    const { container } = render(<RunBadgesView runs={[works]} changes={[change]} />);
    expect(container.querySelector('.run-note').textContent).toContain('CPU rose from 38% to 52%');
  });
});
