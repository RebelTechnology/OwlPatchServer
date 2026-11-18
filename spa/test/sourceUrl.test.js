// @vitest-environment node
// Source tab URL classification: a relative (API-hosted) URL has no host and must not be taken for
// GitHub, nor crash.
import { describe, expect, it } from 'vitest';
import { isGitHubUrl, isHostedUrl } from '../src/utils/sourceUrl';

describe('isGitHubUrl', () => {
  it('is true for github.com URLs', () => {
    expect(isGitHubUrl('https://github.com/pingdynasty/OwlPatches/blob/master/A.hpp')).toBe(true);
  });
  it('is false for relative API-hosted paths, without throwing', () => {
    expect(isGitHubUrl('/api/patch/abc123/files/Flow.hpp')).toBe(false);
    expect(isGitHubUrl('files/Flow.hpp')).toBe(false);
  });
  it('is false for hosted absolute URLs and empty input', () => {
    expect(isGitHubUrl('https://www.rebeltech.org/api/patch/abc/files/A.hpp')).toBe(false);
    expect(isGitHubUrl('')).toBe(false);
    expect(isGitHubUrl(undefined)).toBe(false);
  });
});

describe('isHostedUrl', () => {
  it('is true for relative API-hosted paths, without throwing', () => {
    expect(isHostedUrl('/api/patch/abc123/files/Flow.hpp')).toBe(true);
    expect(isHostedUrl('/wp-content/uploads/patch-files/1/A.cpp')).toBe(true);
  });
  it('is true for the site domains', () => {
    expect(isHostedUrl('https://www.rebeltech.org/api/patch/abc/files/A.hpp')).toBe(true);
    expect(isHostedUrl('http://hoxtonowl.com/wp-content/uploads/patch-files/A.cpp')).toBe(true);
  });
  it('is false for GitHub and other hosts, and empty input', () => {
    expect(isHostedUrl('https://github.com/a/b/blob/master/A.hpp')).toBe(false);
    expect(isHostedUrl('https://example.com/A.hpp')).toBe(false);
    expect(isHostedUrl('')).toBe(false);
    expect(isHostedUrl(null)).toBe(false);
  });
});
