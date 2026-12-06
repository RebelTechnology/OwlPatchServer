import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AuthorLink from './AuthorLink';
import { authorPath } from '../../lib/authorPath';

afterEach(cleanup);

describe('AuthorLink (issue110)', () => {
  it('links the author name to the author page, not to a filtered search', () => {
    const { container } = render(<MemoryRouter><AuthorLink author="Alice B/C" /></MemoryRouter>);
    const a = container.querySelector('a');
    expect(a.textContent).toBe('Alice B/C');
    expect(a.getAttribute('href')).toBe('/patches/authors/Alice%20B%2FC');
    expect(a.getAttribute('href')).toBe(authorPath('Alice B/C'));
  });

  it('shows nothing without an author', () => {
    expect(render(<MemoryRouter><AuthorLink /></MemoryRouter>).container.innerHTML).toBe('');
  });
});
