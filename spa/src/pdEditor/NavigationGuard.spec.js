import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Link, MemoryRouter } from 'react-router-dom';
import NavigationGuard, { LEAVE_MESSAGE } from './NavigationGuard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(when) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <div>
            <NavigationGuard when={when} />
            <Link to="/other">go</Link>
          </div>
        ),
      },
      { path: '/other', element: <p>other page</p> },
    ],
    { initialEntries: ['/'] }
  );
  const utils = render(<RouterProvider router={router} />);
  return { router, ...utils };
}

describe('NavigationGuard', () => {
  it('stays on the page when the prompt is dismissed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { router, getByText } = setup(true);
    fireEvent.click(getByText('go'));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(LEAVE_MESSAGE));
    expect(router.state.location.pathname).toBe('/');
  });

  it('leaves when the prompt is accepted', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { router, getByText } = setup(true);
    fireEvent.click(getByText('go'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('asks on back too, and stays when dismissed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const router = createMemoryRouter(
      [
        { path: '/', element: <NavigationGuard when /> },
        { path: '/other', element: <p>other page</p> },
      ],
      { initialEntries: ['/other', '/'], initialIndex: 1 }
    );
    render(<RouterProvider router={router} />);
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(LEAVE_MESSAGE));
    expect(router.state.location.pathname).toBe('/');
  });

  it('never asks when clean', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { router, getByText } = setup(false);
    fireEvent.click(getByText('go'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does nothing without a data router', () => {
    const { container } = render(
      <MemoryRouter>
        <NavigationGuard when />
      </MemoryRouter>
    );
    expect(container.innerHTML).toBe('');
  });
});
