import { describe, it, expect } from 'vitest';
import editPatchForm from './editPatchForm';

describe('editPatchForm githubUrl', () => {
  it('starts empty, follows the field, and loads from the patch being edited', () => {
    const initial = editPatchForm(undefined, { type: '@@INIT' });
    expect(initial.githubUrl).toBe('');
    const typed = editPatchForm(initial, { type: 'UPDATE_PATCH_GITHUB_URL', githubUrl: 'https://github.com/a/b' });
    expect(typed.githubUrl).toBe('https://github.com/a/b');
    const loaded = editPatchForm(initial, { type: 'LOAD_PATCH_INTO_EDIT_PATCH_FORM', patch: { name: 'P', github: [], githubUrl: 'https://github.com/a/p' } });
    expect(loaded.githubUrl).toBe('https://github.com/a/p');
    expect(editPatchForm(initial, { type: 'LOAD_PATCH_INTO_EDIT_PATCH_FORM', patch: { name: 'P', github: [] } }).githubUrl).toBe('');
  });

  it('forgets the error on the field when it changes', () => {
    const bad = editPatchForm(undefined, { type: 'INVALID_FIELD_DATA', field: 'githubUrl', error: 'No.' });
    expect(bad.invalidFields.githubUrl).toBe('No.');
    expect(editPatchForm(bad, { type: 'UPDATE_PATCH_GITHUB_URL', githubUrl: 'x' }).invalidFields.githubUrl).toBeUndefined();
  });
});

describe('editPatchForm originalAuthor', () => {
  it('starts empty, follows the field, and loads from the patch being edited', () => {
    const initial = editPatchForm(undefined, { type: '@@INIT' });
    expect(initial.originalAuthor).toBe('');
    expect(editPatchForm(initial, { type: 'UPDATE_PATCH_ORIGINAL_AUTHOR', originalAuthor: 'Ann' }).originalAuthor).toBe('Ann');
    const loaded = editPatchForm(initial, { type: 'LOAD_PATCH_INTO_EDIT_PATCH_FORM', patch: { name: 'P', github: [], originalAuthor: 'Ann' } });
    expect(loaded.originalAuthor).toBe('Ann');
    expect(editPatchForm(initial, { type: 'LOAD_PATCH_INTO_EDIT_PATCH_FORM', patch: { name: 'P', github: [] } }).originalAuthor).toBe('');
  });

  it('forgets the error on the field when it changes', () => {
    const bad = editPatchForm(undefined, { type: 'INVALID_FIELD_DATA', field: 'originalAuthor', error: 'No.' });
    expect(bad.invalidFields.originalAuthor).toBe('No.');
    expect(editPatchForm(bad, { type: 'UPDATE_PATCH_ORIGINAL_AUTHOR', originalAuthor: 'x' }).invalidFields.originalAuthor).toBeUndefined();
  });
});
