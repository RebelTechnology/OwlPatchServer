import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';

vi.mock('../../utils/apiRequest', () => ({
  default: () => Promise.resolve({ json: () => Promise.resolve({ success: true, result:
    { title: 'T', slug: 't', published: true, narrative: '', patchCards: [], author: { name: 'Mock Editor' } } }) })
}));

import CollectionPage from './CollectionPage';

afterEach(cleanup);

describe('CollectionPage (issue110)', () => {
  it('links the collection author to the author page', async () => {
    const store = configureStore([])({ currentUser: {} });
    const { container } = render(
      <Provider store={store}><MemoryRouter initialEntries={['/collections/t']}>
        <Routes><Route path="/collections/:slug" element={<CollectionPage />} /></Routes>
      </MemoryRouter></Provider>);
    await waitFor(() => expect(container.querySelector('#collection-author a')).not.toBeNull());
    expect(container.querySelector('#collection-author a').getAttribute('href')).toBe('/patches/authors/Mock%20Editor');
  });
});
