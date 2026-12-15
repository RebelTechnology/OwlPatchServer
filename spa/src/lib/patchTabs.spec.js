import { describe, it, expect } from 'vitest';
import { TABS, tabFromHash, isLegacyTabHash } from './patchTabs';

describe('patch tabs', () => {
  it('are About, Play, Compare and Code, in that order', () => {
    expect(TABS).toEqual(['About', 'Play', 'Compare', 'Code']);
  });

  it('map old tab names to the new ones', () => {
    expect(tabFromHash('#Device')).toBe('Play');
    expect(tabFromHash('#Emulate')).toBe('Play');
    expect(tabFromHash('#Source')).toBe('Code');
    expect(tabFromHash('#Play')).toBe('Play');
    expect(tabFromHash('Code')).toBe('Code');
    expect(tabFromHash('#About')).toBe('About');
    expect(tabFromHash('#Compare')).toBe('Compare');
  });

  it('ignore other hashes', () => {
    expect(tabFromHash('')).toBe(null);
    expect(tabFromHash('#nothing')).toBe(null);
    expect(tabFromHash(undefined)).toBe(null);
  });

  it('tell old names from current ones', () => {
    expect(isLegacyTabHash('#Device')).toBe(true);
    expect(isLegacyTabHash('#Source')).toBe(true);
    expect(isLegacyTabHash('#Play')).toBe(false);
    expect(isLegacyTabHash('#toString')).toBe(false);
  });
});
