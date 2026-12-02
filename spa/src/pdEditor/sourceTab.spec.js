import { describe, it, expect } from 'vitest';
import { fileTabLabel, sourceFileView, storedFileName } from './sourceTab';

const ID = '0123456789abcdef01234567';
const stored = (name) => '/api/patch/' + ID + '/files/' + name;

describe('storedFileName', () => {
  it('names a file the API stores for this patch, relative or on any host', () => {
    const patch = { _id: ID };
    expect(storedFileName(patch, stored('main.pd'))).toBe('main.pd');
    expect(storedFileName(patch, 'https://example.org' + stored('voice.pd'))).toBe('voice.pd');
    expect(storedFileName({ _id: ID.toUpperCase() }, stored('main.pd'))).toBe('main.pd');
  });

  it('is null for another patch, a GitHub or old upload URL, or bad input', () => {
    expect(storedFileName({ _id: 'ffffffffffffffffffffffff' }, stored('main.pd'))).toBeNull();
    expect(storedFileName({ _id: ID }, 'https://github.com/a/b/blob/master/main.pd')).toBeNull();
    expect(storedFileName({ _id: ID }, 'https://www.rebeltech.org/wp-content/uploads/x/main.pd')).toBeNull();
    expect(storedFileName({ _id: ID }, 'not a url')).toBeNull();
    expect(storedFileName(null, stored('main.pd'))).toBeNull();
    expect(storedFileName({ _id: ID }, undefined)).toBeNull();
  });
});

describe('sourceFileView', () => {
  it('opens the stored .pd files of pd, heavy and pdlang patches in the editor', () => {
    for (const compilationType of ['pd', 'heavy', 'pdlang', 'PdLang']) {
      const patch = { _id: ID, compilationType, github: [stored('main.pd'), stored('voice.pd')] };
      expect(sourceFileView(patch, stored('main.pd'))).toBe('editor');
      expect(sourceFileView(patch, stored('voice.pd'))).toBe('editor');
    }
    // the API's default type with a .pd main file is a Pd patch
    const cpp = { _id: ID, compilationType: 'cpp', github: [stored('main.pd')] };
    expect(sourceFileView(cpp, stored('main.pd'))).toBe('editor');
  });

  it('keeps the drawing for a .pd file the editor does not open', () => {
    const url = 'https://www.rebeltech.org/wp-content/uploads/x/main.pd';
    expect(sourceFileView({ _id: ID, compilationType: 'pd', github: [url] }, url)).toBe('pd-drawing');
    // a Pd file in a patch that is not a Pd patch
    const faust = { _id: ID, compilationType: 'faust', github: [stored('main.dsp'), stored('x.pd')] };
    expect(sourceFileView(faust, stored('x.pd'))).toBe('pd-drawing');
  });

  it('keeps the other views for other files, also in a Pd patch', () => {
    const patch = { _id: ID, compilationType: 'pd', github: [stored('main.pd'), stored('lib.cpp')] };
    expect(sourceFileView(patch, stored('lib.cpp'))).toBe('code');
    expect(sourceFileView(patch, stored('x.gendsp'))).toBe('gen');
    expect(sourceFileView(patch, stored('a.wav'))).toBe('binary');
    expect(sourceFileView(patch, stored('a.bin'))).toBe('binary');
    expect(sourceFileView({ _id: ID, compilationType: 'cpp' }, 'https://github.com/a/b/blob/master/x.cpp')).toBe('code');
  });
});

describe('nested file names (L5b)', () => {
  const patch = { _id: ID, compilationType: 'pdlang' };

  it('names a stored file with its folders, up to three segments', () => {
    expect(storedFileName(patch, stored('lib/voice.pd'))).toBe('lib/voice.pd');
    expect(storedFileName(patch, stored('lib/osc/saw.pd'))).toBe('lib/osc/saw.pd');
    expect(storedFileName(patch, 'https://example.org' + stored('lib/voice.pd'))).toBe('lib/voice.pd');
  });

  it('refuses names the API does not store', () => {
    for (const n of ['a/b/c/d.pd', 'lib/../x.pd', '../x.pd', 'lib//x.pd', 'lib/.x.pd', 'lib%2Fx.pd', '.hidden/x.pd']) {
      expect(storedFileName(patch, stored(n)), n).toBeNull();
    }
  });

  it('opens a nested .pd file in the editor and labels its tab with the folders', () => {
    expect(sourceFileView({ ...patch, github: [stored('lib/voice.pd')] }, stored('lib/voice.pd'))).toBe('editor');
    expect(fileTabLabel(stored('lib/voice.pd'))).toBe('lib/voice.pd');
    expect(fileTabLabel('https://example.org' + stored('main.pd'))).toBe('main.pd');
    expect(fileTabLabel('https://github.com/a/b/blob/master/src/x.cpp')).toBe('x.cpp');
    expect(fileTabLabel(undefined)).toBe('');
  });
});
