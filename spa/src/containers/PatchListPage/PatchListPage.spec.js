import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import PatchListPage from './PatchListPage';

vi.mock('../../index', () => ({ dispatch: () => {} }));
vi.mock('actions', async importOriginal => ({
  ...(await importOriginal()),
  setPatchListTopFilter: () => ({ type: 'NOOP' }),
  setPatchListSearchTerm: () => ({ type: 'NOOP' }),
  fetchPatchesAuthorsTags: () => ({ type: 'NOOP' }),
  deletePatch: () => ({ type: 'NOOP' })
}));

afterEach(cleanup);

const show = () => {
  const store = configureStore([])({
    patchListFilter: { topFilter: 'my-patches', subFilter: [] },
    patchListSearch: { searchTerm: '' },
    currentUser: { loggedIn: true, ID: 7, display_name: 'Alice' },
    owlState: {},
    patches: { items: [] }
  });
  return render(<Provider store={store}><MemoryRouter><PatchListPage routeParams={{ topFilter: 'my-patches' }} /></MemoryRouter></Provider>);
};

describe('My Patches', () => {
  it('starts a patch with Create patch only: no New Pd patch entry', () => {
    const { container } = show();
    expect(container.querySelectorAll('a[href="/create-patch"]').length).toBe(1);
    expect(container.textContent).not.toMatch(/New Pd patch/);
    expect(container.querySelector('button.new-pd-patch-tile')).toBeNull();
  });

  it('shows the profile box read-only', () => {
    const { container } = show();
    expect(container.querySelector('#profile-view')).not.toBeNull();
    expect(container.querySelector('#profile-form')).toBeNull();
  });
});
