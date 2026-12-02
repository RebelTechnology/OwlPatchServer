import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { Provider } from 'react-redux';
import { createStore, applyMiddleware } from 'redux';
import { thunk } from 'redux-thunk';
import NewPdPatch from './NewPdPatch';

vi.mock('../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const hostError = (code, message, field) => Object.assign(new Error(message), { name: 'HostError', code, field });

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

function show({ loggedIn = true, create } = {}) {
  const host = { storage: { create: create || vi.fn(async () => ({ id: 'abc123' })) } };
  const fetchImpl = vi.fn(async () => json({ result: { _id: 'abc123', seoName: 'brand-new' } }));
  const store = createStore((s) => s, { currentUser: { loggedIn } }, applyMiddleware(thunk));
  const view = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/patches/my-patches']}>
        <Routes>
          <Route path="*" element={<><NewPdPatch hostFactory={() => host} fetchImpl={fetchImpl} /><Where /></>} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  return { ...view, host, fetchImpl };
}

// react-modal renders into document.body, outside the render container.
const byId = (id) => document.getElementById(id);

describe('NewPdPatch', () => {
  it('is not shown to a signed-out user', () => {
    const { queryByText } = show({ loggedIn: false });
    expect(queryByText('New Pd patch')).toBeNull();
  });

  it('opens a dialog from the entry, creates the patch and opens its editor', async () => {
    const { getByText, host, getByTestId } = show();
    expect(document.querySelector('.new-pd-patch-dialog')).toBeNull();
    fireEvent.click(getByText('New Pd patch'));
    expect(document.querySelector('.new-pd-patch-dialog')).not.toBeNull();
    fireEvent.change(byId('new-pd-patch-name'), { target: { value: 'Brand new' } });
    fireEvent.click(document.querySelector('.new-pd-patch-dialog button[type="submit"]'));
    await waitFor(() => expect(getByTestId('where').textContent).toBe('/patch/brand-new/editor'));
    expect(host.storage.create).toHaveBeenCalledTimes(1);
    expect(host.storage.create.mock.calls[0][0].name).toBe('Brand new');
  });

  it('shows a taken name as an error on the name field and stays', async () => {
    const create = vi.fn(async () => {
      throw hostError('invalid', 'POST /patches: Patch name already taken.', 'name');
    });
    const { getByText, getByTestId } = show({ create });
    fireEvent.click(getByText('New Pd patch'));
    fireEvent.change(byId('new-pd-patch-name'), { target: { value: 'Taken' } });
    fireEvent.click(document.querySelector('.new-pd-patch-dialog button[type="submit"]'));
    await waitFor(() => expect(document.querySelector('.new-pd-patch-field-error')).not.toBeNull());
    expect(document.querySelector('.new-pd-patch-field-error').textContent).toBe('Patch name already taken.');
    expect(byId('new-pd-patch-name').getAttribute('aria-invalid')).toBe('true');
    expect(getByTestId('where').textContent).toBe('/patches/my-patches');
    // typing again clears the field error
    fireEvent.change(byId('new-pd-patch-name'), { target: { value: 'Taken 2' } });
    expect(document.querySelector('.new-pd-patch-field-error')).toBeNull();
  });

  it('an empty name is a field error and sends nothing', async () => {
    const { getByText, host } = show();
    fireEvent.click(getByText('New Pd patch'));
    fireEvent.click(document.querySelector('.new-pd-patch-dialog button[type="submit"]'));
    await waitFor(() => expect(document.querySelector('.new-pd-patch-field-error')).not.toBeNull());
    expect(host.storage.create).not.toHaveBeenCalled();
  });

  it('a create failure is shown in the dialog, which stays open', async () => {
    const create = vi.fn(async () => {
      throw hostError('unavailable', 'POST /uploads: HTTP 503');
    });
    const { getByText, getByTestId } = show({ create });
    fireEvent.click(getByText('New Pd patch'));
    fireEvent.change(byId('new-pd-patch-name'), { target: { value: 'A' } });
    fireEvent.click(document.querySelector('.new-pd-patch-dialog button[type="submit"]'));
    await waitFor(() => expect(document.querySelector('.new-pd-patch-error')).not.toBeNull());
    expect(document.querySelector('.new-pd-patch-error').textContent).toContain('HTTP 503');
    expect(document.querySelector('.new-pd-patch-field-error')).toBeNull();
    expect(getByTestId('where').textContent).toBe('/patches/my-patches');
  });

  it('Cancel closes the dialog', () => {
    const { getByText } = show();
    fireEvent.click(getByText('New Pd patch'));
    fireEvent.click(getByText('Cancel'));
    expect(document.querySelector('.new-pd-patch-dialog')).toBeNull();
  });
});
