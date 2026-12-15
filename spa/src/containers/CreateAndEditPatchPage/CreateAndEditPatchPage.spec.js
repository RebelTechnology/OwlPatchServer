import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createStore, combineReducers } from 'redux';
import editPatchForm from '../../reducers/editPatchForm';

const saved = vi.hoisted(() => ({ calls: [] }));

vi.mock('components', () => ({ CompilationTypeSelector: Object.assign(() => <div />, { hasDeviceBuild: () => false }) }));
vi.mock('actions', async () => {
  const a = type => (payload) => ({ type, ...(payload && typeof payload === 'object' ? payload : {}) });
  return {
    addGitHubFile: a('NOOP'), clearEditPatchForm: a('CLEAR_EDIT_PATCH_FORM'), clearSourceFileErrors: a('NOOP'),
    compilePatch: a('NOOP'), gitHubURLFieldChange: a('NOOP'), removeGitHubFile: a('NOOP'),
    removeUploadedPatchFile: a('NOOP'), serverUploadPatchFiles: a('NOOP'), setMainSourceFile: a('NOOP'),
    sourceFileChange: a('NOOP'), updateCompilationType: a('NOOP'),
    loadPatchInToEditPatchForm: patch => ({ type: 'LOAD_PATCH_INTO_EDIT_PATCH_FORM', patch }),
    updatePatchName: patchName => ({ type: 'UPDATE_PATCH_NAME', patchName }),
    updatePatchGithubUrl: githubUrl => ({ type: 'UPDATE_PATCH_GITHUB_URL', githubUrl }),
    updatePatchOriginalAuthor: originalAuthor => ({ type: 'UPDATE_PATCH_ORIGINAL_AUTHOR', originalAuthor }),
    serverCreateOrUpdatePatch: (patch, options) => { saved.calls.push({ patch, options }); return { type: 'NOOP' }; },
  };
});

import CreateAndEditPatchPage from './CreateAndEditPatchPage';

afterEach(() => { cleanup(); saved.calls.length = 0; });

const stored = { _id: '1', seoName: 'foo', name: 'Foo', github: [], githubUrl: 'https://github.com/alice/foo' };

const setup = (url, patches = { foo: stored }) => {
  const store = createStore(combineReducers({
    editPatchForm, currentUser: (s = { loggedIn: true }) => s, patchDetails: (s = { patches }) => s,
  }));
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[ url ]}>
        <Routes>
          <Route path="/patches/create" element={<CreateAndEditPatchPage />} />
          <Route path="/patch/:patchSeoName/edit" element={<CreateAndEditPatchPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
};

describe('CreateAndEditPatchPage GitHub link', () => {
  it('is an empty optional field on a new patch, and is saved with the patch when set', () => {
    const { container } = setup('/patches/create');
    const input = container.querySelector('#frm-patch-github-url');
    expect(input.value).toBe('');
    expect(input.getAttribute('type')).toBe('url');
    fireEvent.change(input, { target: { value: 'https://github.com/alice/new' } });
    fireEvent.click(container.querySelector('.btn-large'));
    const { patch } = saved.calls[0];
    expect(patch.githubUrl).toBe('https://github.com/alice/new');
    expect(patch.github).toEqual([]);
  });

  it('sends no link for a new patch that has none', () => {
    const { container } = setup('/patches/create');
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch).not.toHaveProperty('githubUrl');
  });

  it('is prefilled when editing, and an emptied field is sent empty so the API clears it', () => {
    const { container } = setup('/patch/foo/edit');
    const input = container.querySelector('#frm-patch-github-url');
    expect(input.value).toBe('https://github.com/alice/foo');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch.githubUrl).toBe('');
  });
});

describe('CreateAndEditPatchPage original author', () => {
  it('is an empty optional field on a new patch, and is saved with the patch when set', () => {
    const { container } = setup('/patches/create');
    const input = container.querySelector('#frm-patch-original-author-input');
    expect(input.value).toBe('');
    expect(input.getAttribute('maxlength')).toBe('100');
    fireEvent.change(input, { target: { value: 'Emilie Gillet' } });
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch.originalAuthor).toBe('Emilie Gillet');
  });

  it('sends none for a new patch that has none', () => {
    const { container } = setup('/patches/create');
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch).not.toHaveProperty('originalAuthor');
  });

  it('is prefilled when editing, changed on save, and an emptied field is sent empty so the API clears it', () => {
    const { container } = setup('/patch/foo/edit', { foo: { ...stored, originalAuthor: 'Emilie Gillet' } });
    const input = container.querySelector('#frm-patch-original-author-input');
    expect(input.value).toBe('Emilie Gillet');
    fireEvent.change(input, { target: { value: 'Mutable' } });
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch.originalAuthor).toBe('Mutable');
    saved.calls.length = 0;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(container.querySelector('.btn-large'));
    expect(saved.calls[0].patch.originalAuthor).toBe('');
  });
});
