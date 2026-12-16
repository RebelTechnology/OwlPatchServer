import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';

let collections = [];
const request = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, result: collections }) }));
let composition = false;
vi.mock('../../features', () => ({ get compositionEnabled() { return composition; } }));
vi.mock('../../utils/apiRequest', () => ({ default: (...args) => request(...args) }));

import NavBar from './NavBar';

afterEach(() => { cleanup(); request.mockClear(); });

const renderNav = () => {
  const store = configureStore([])({ currentUser: {} });
  return render(
    <Provider store={store}><MemoryRouter>
      <NavBar location={{ pathname: '/patches/latest' }} />
    </MemoryRouter></Provider>);
};

const collectionsLink = container => container.querySelector('#secondary-nav-bar a[href="/collections"]');

describe('NavBar collections link', () => {
  it('is hidden while there are no collections', async () => {
    collections = [];
    const { container } = renderNav();
    await waitFor(() => expect(request).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(collectionsLink(container)).toBeNull();
    expect(container.querySelector('a[href="/patches/latest"]')).not.toBeNull();
  });

  it('shows once a collection exists', async () => {
    collections = [{ slug: 'a', title: 'A', published: true }];
    const { container } = renderNav();
    await waitFor(() => expect(collectionsLink(container)).not.toBeNull());
    expect(collectionsLink(container).textContent).toBe('Collections');
  });
});

describe('NavBar composition link', () => {
  const composeLink = container => container.querySelector('#secondary-nav-bar a[href="/compose"]');

  it('is hidden by default', () => {
    composition = false;
    const { container } = renderNav();
    expect(composeLink(container)).toBeNull();
  });

  it('shows when composition is on', () => {
    composition = true;
    const { container } = renderNav();
    expect(composeLink(container)).not.toBeNull();
    composition = false;
  });
});
