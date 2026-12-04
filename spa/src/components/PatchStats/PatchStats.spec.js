import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { PatchStats } from 'components';

afterEach(cleanup);

const built = { _id: 'abc', sysExAvailable: true, sysExLastUpdated: '2026-11-20T10:00:00.000Z' };
const owl2 = { compiledAt: '2026-11-20T10:00:00.000Z', compiler: 'OwlProgram v24.1' };

describe('PatchStats', () => {

  it('labels the SysEx build with the compiler it was made with', () => {
    const { container } = render(<PatchStats patch={{ ...built, builds: { OWL2: owl2 } }} />);
    expect(container.querySelector('.sysExDownloadLink').parentNode.textContent).to.contain('with OwlProgram v24.1');
  });

  it('shows no compiler for a patch without build records, and no failure', () => {
    const { container } = render(<PatchStats patch={built} />);
    expect(container.textContent).to.not.contain(' with ');
    expect(container.querySelector('.build-failure')).to.equal(null);
  });

  it('offers the OWL3 build when there is one', () => {
    const patch = { ...built, builds: { OWL2: owl2, OWL3: { compiledAt: '2026-11-21T10:00:00.000Z', compiler: 'OwlProgram v24.1' } } };
    const { container } = render(<PatchStats patch={patch} />);
    const link = container.querySelector('.sysExOwl3DownloadLink');
    expect(link.getAttribute('href')).to.contain('platform=OWL3');
    expect(link.parentNode.textContent).to.contain('with OwlProgram v24.1');
  });

  it('tells the author that the latest compile failed, with the log, and that the last good build is kept', () => {
    const patch = { ...built, builds: { OWL2: owl2 },
      buildFailures: { OWL2: { failedAt: '2026-11-22T10:00:00.000Z', compilerImage: 'x', log: 'GainPatch.hpp:1:1: error: nope' } } };
    const { container } = render(<PatchStats patch={patch} />);
    const failure = container.querySelector('.build-failure');
    expect(failure.textContent).to.contain('The latest OWL2 compile failed');
    expect(failure.textContent).to.contain('last good one');
    expect(failure.querySelector('pre').textContent).to.equal('GainPatch.hpp:1:1: error: nope');
    expect(container.querySelector('.sysExDownloadLink')).to.exist; // still downloadable
  });

  it('says there is no build yet when the first compile failed', () => {
    const patch = { _id: 'abc', buildFailures: { OWL2: { failedAt: '2026-11-22T10:00:00.000Z', log: 'boom' } } };
    const { container } = render(<PatchStats patch={patch} />);
    expect(container.querySelector('.build-failure').textContent).to.contain('There is no build yet');
  });
});
