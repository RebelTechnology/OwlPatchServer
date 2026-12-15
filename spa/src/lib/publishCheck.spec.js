import { describe, it, expect } from 'vitest';
import { publishChecks, failedChecks, hasSysexBuild, DEFAULT_PARAMETERS } from './publishCheck';

const complete = { description: 'd', instructions: 'i', parameters: [ { id: 3, name: 'Cutoff' } ] };
const failing = (patch, hasSysex) => failedChecks(patch, { hasSysex }).map(c => c.id);

describe('publishChecks', () => {
  it('passes a complete patch with a build', () => {
    expect(failing(complete, true)).toEqual([]);
  });
  it.each([
    ['description', { description: ' ' }, true],
    ['instructions', { instructions: undefined }, true],
    ['parameters', { parameters: [] }, true],
    ['parameters', { parameters: DEFAULT_PARAMETERS }, true],
    ['sysex', {}, false],
  ])('fails %s alone', (id, change, hasSysex) => {
    expect(failing({ ...complete, ...change }, hasSysex)).toEqual([id]);
  });
  it('lists everything at once', () => {
    expect(failing({}, false)).toEqual(['description', 'instructions', 'parameters', 'sysex']);
  });
  it('finds a build on any platform', () => {
    expect(hasSysexBuild({ sysExAvailable: true })).toBe(true);
    expect(hasSysexBuild({ builds: { OWL3: {} } })).toBe(true);
    expect(hasSysexBuild({ builds: {} })).toBe(false);
    expect(hasSysexBuild(undefined)).toBe(false);
  });
});
