import { describe, it, expect } from 'vitest';
import { editorKindOf, editorPath } from './eligibility';

describe('editorKindOf', () => {
  it('opens pdlang, pd and heavy patches', () => {
    expect(editorKindOf({ compilationType: 'pdlang' })).toBe('pdlang');
    expect(editorKindOf({ compilationType: 'pd' })).toBe('pd');
    expect(editorKindOf({ compilationType: 'heavy' })).toBe('pd');
    expect(editorKindOf({ compilationType: 'PD' })).toBe('pd');
  });

  it('decides a cpp or untyped patch by its main entry', () => {
    const entry = '/api/patch/1/files/main.pd';
    expect(editorKindOf({ compilationType: 'cpp', github: [entry] })).toBe('pd');
    expect(editorKindOf({ github: ['/api/patch/1/files/Main.PD?x=1'] })).toBe('pd');
    expect(editorKindOf({ compilationType: 'cpp', github: ['/api/patch/1/files/p.cpp'] })).toBe(null);
    expect(editorKindOf({ compilationType: 'cpp', github: [] })).toBe(null);
    expect(editorKindOf({ compilationType: 'cpp' })).toBe(null);
  });

  it('does not open other kinds or a missing patch', () => {
    for (const t of ['faust', 'gen', 'soul', 'maximilian']) {
      expect(editorKindOf({ compilationType: t, github: ['/api/patch/1/files/a.pd'] })).toBe(null);
    }
    expect(editorKindOf(undefined)).toBe(null);
  });

  it('builds the editor path from the seoName', () => {
    expect(editorPath({ seoName: 'my-patch' })).toBe('/patch/my-patch/editor');
  });
});
