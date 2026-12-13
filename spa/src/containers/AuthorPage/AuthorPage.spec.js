import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { AuthorPage, safeWebsiteUrl } from './AuthorPage';
import routes from '../../routes';

vi.mock('../../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const patch = (id, name, authorName, published = true) => ({ _id: id, name, seoName: name, published, author: { name: authorName }, tags: [], description: `${name} d` });
const patches = [ patch('1', 'Delay', 'Alice'), patch('2', 'Hidden', 'Alice', false), patch('3', 'Fuzz', 'Bob') ];

const setup = (authorName, authors) => {
  const store = configureStore([])({ owlState: {} });
  const fetchPatchesAuthorsTags = vi.fn(() => Promise.resolve());
  const view = render(
    <Provider store={store}>
      <MemoryRouter>
        <AuthorPage authorName={authorName} authors={authors} patches={patches} loggedIn={false} fetchPatchesAuthorsTags={fetchPatchesAuthorsTags} />
      </MemoryRouter>
    </Provider>
  );
  return { ...view, fetchPatchesAuthorsTags };
};

describe('AuthorPage', () => {
  it('shows the profile and the published patches', async () => {
    const { container, fetchPatchesAuthorsTags } = setup('Alice', [ { name: 'Alice', wordpressId: 7, blurb: 'I make <b>delays</b>', website: 'https://example.com/a', avatarUrl: '/api/users/7/avatar?v=1' } ]);
    expect(fetchPatchesAuthorsTags).toHaveBeenCalled();
    expect(container.querySelector('#author-name').textContent).toBe('Alice');
    expect(container.querySelector('#author-blurb').textContent).toBe('I make <b>delays</b>');
    expect(container.querySelector('#author-blurb b')).toBeNull();
    const site = container.querySelector('#author-website a');
    expect(site.getAttribute('href')).toBe('https://example.com/a');
    expect(site.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.querySelector('.author-avatar').getAttribute('src')).toBe('/api/users/7/avatar?v=1');
        expect(container.querySelectorAll('.patch-tile').length).toBe(1);
    expect(container.querySelector('.patch-title').textContent).toBe('Delay');
  });

  it('links the author of each patch tile to the author page', () => {
    const { container } = setup('Alice', [ { name: 'Alice' } ]);
    expect(container.querySelector('.patch-tile a.author-name, .patch-tile [class*="author-name"]').getAttribute('href')).toBe('/patches/authors/Alice');
  });

  it('works without a profile', async () => {
    const { container } = setup('Bob', [ { name: 'Bob' } ]);
    expect(container.querySelector('#author-name').textContent).toBe('Bob');
    expect(container.querySelector('#author-blurb')).toBeNull();
    expect(container.querySelector('#author-website')).toBeNull();
    expect(container.querySelector('.author-avatar')).toBeNull();
        expect(container.querySelectorAll('.patch-tile').length).toBe(1);
  });

  it('shows none of the SoundCloud, Bandcamp, GitHub and community fields, even when the author has them', () => {
    const { container } = setup('Alice', [ { name: 'Alice', blurb: 'Hi', soundcloud: 'https://soundcloud.com/alice', bandcamp: 'https://alice.bandcamp.com/',
      github: 'https://github.com/alice', community: 'alice_1' } ]);
    expect(container.querySelector('#author-blurb').textContent).toBe('Hi');
    expect(container.querySelector('#author-profile a')).toBeNull();
    expect(container.querySelector('#author-soundcloud, #author-bandcamp, #author-github, #author-community, #author-contact')).toBeNull();
    expect(container.textContent).not.toMatch(/SoundCloud|Bandcamp|GitHub|get in touch/i);
  });

  it('does not link a website that is not http(s)', () => {
    const { container } = setup('Alice', [ { name: 'Alice', website: 'javascript:alert(1)' } ]);
    expect(container.querySelector('#author-website')).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(safeWebsiteUrl('data:text/html,x')).toBeNull();
    expect(safeWebsiteUrl('http://example.com')).toBe('http://example.com/');
    expect(safeWebsiteUrl(undefined)).toBeNull();
  });

  it('says so for an author nobody knows', async () => {
    const { container } = setup('Nobody', []);
    await waitFor(() => expect(container.querySelector('#author-unknown')).not.toBeNull());
  });

  it('the old /patches/authors/<name> route resolves to the author page', () => {
    const children = routes[0].children;
    const route = children.find(r => r.path === 'patches/authors/:authorName');
    expect(route).toBeTruthy();
    expect(route.element.type.displayName).toMatch(/AuthorPage/);
    // and the plain list route still exists for /patches/authors
    expect(children.some(r => r.path === 'patches/:topFilter?/:subFilter?')).toBe(true);
  });
});
