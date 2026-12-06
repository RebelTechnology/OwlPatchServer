import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { safeGithubUrl } from '../../lib/githubUrl';
import { communityUrl } from './AuthorPage';
import { AuthorPage, safeWebsiteUrl, safeSoundcloudUrl, safeBandcampUrl } from './AuthorPage';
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
    expect(container.querySelector('#author-contact')).toBeNull();
    expect(container.querySelectorAll('.patch-tile').length).toBe(1);
    expect(container.querySelector('.patch-title').textContent).toBe('Delay');
  });

  it('links the author of each patch tile to the author page (issue110)', () => {
    const { container } = setup('Alice', [ { name: 'Alice' } ]);
    expect(container.querySelector('.patch-tile a.author-name, .patch-tile [class*="author-name"]').getAttribute('href')).toBe('/patches/authors/Alice');
  });

  it('works without a profile', async () => {
    const { container } = setup('Bob', [ { name: 'Bob' } ]);
    expect(container.querySelector('#author-name').textContent).toBe('Bob');
    expect(container.querySelector('#author-blurb')).toBeNull();
    expect(container.querySelector('#author-website')).toBeNull();
    expect(container.querySelector('.author-avatar')).toBeNull();
    expect(container.querySelector('#author-contact')).toBeNull();
    expect(container.querySelectorAll('.patch-tile').length).toBe(1);
  });

  it('shows the SoundCloud and Bandcamp links only when set', () => {
    const both = setup('Alice', [ { name: 'Alice', soundcloud: 'https://soundcloud.com/alice', bandcamp: 'https://alice.bandcamp.com/' } ]);
    const sc = both.container.querySelector('#author-soundcloud a');
    const bc = both.container.querySelector('#author-bandcamp a');
    expect(sc.getAttribute('href')).toBe('https://soundcloud.com/alice');
    expect(bc.getAttribute('href')).toBe('https://alice.bandcamp.com/');
    [ sc, bc ].forEach(a => {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('target')).toBe('_blank');
    });
    cleanup();
    const one = setup('Alice', [ { name: 'Alice', soundcloud: 'https://soundcloud.com/alice' } ]);
    expect(one.container.querySelector('#author-soundcloud a')).not.toBeNull();
    expect(one.container.querySelector('#author-bandcamp')).toBeNull();
    cleanup();
    const none = setup('Alice', [ { name: 'Alice' } ]);
    expect(none.container.querySelector('#author-soundcloud')).toBeNull();
    expect(none.container.querySelector('#author-bandcamp')).toBeNull();
  });

  it('never links a SoundCloud or Bandcamp value that is not https on the right host', () => {
    const { container } = setup('Alice', [ { name: 'Alice', soundcloud: 'javascript:alert(1)', bandcamp: 'https://evil.org/x.bandcamp.com' } ]);
    expect(container.querySelector('#author-soundcloud')).toBeNull();
    expect(container.querySelector('#author-bandcamp')).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    for (const bad of [ 'http://soundcloud.com/a', 'https://evilsoundcloud.com/a', 'https://soundcloud.com.evil.org/', 'https://soundcloud.com@evil.org/', 'data:text/html,x', '', undefined, 5 ]) {
      expect(safeSoundcloudUrl(bad), String(bad)).toBeNull();
    }
    for (const bad of [ 'http://a.bandcamp.com', 'https://evilbandcamp.com', 'https://a.bandcamp.com.evil.org', 'https://u:p@a.bandcamp.com', 'javascript:alert(1)', '', null ]) {
      expect(safeBandcampUrl(bad), String(bad)).toBeNull();
    }
    expect(safeSoundcloudUrl('https://www.soundcloud.com/a')).toBe('https://www.soundcloud.com/a');
    expect(safeBandcampUrl('https://bandcamp.com/a')).toBe('https://bandcamp.com/a');
  });

  it('shows the GitHub link only when set, and only for https on github.com', () => {
    const set = setup('Alice', [ { name: 'Alice', github: 'https://github.com/alice' } ]);
    const a = set.container.querySelector('#author-github a');
    expect(a.getAttribute('href')).toBe('https://github.com/alice');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
    cleanup();
    expect(setup('Alice', [ { name: 'Alice' } ]).container.querySelector('#author-github')).toBeNull();
    cleanup();
    expect(setup('Alice', [ { name: 'Alice', github: 'javascript:alert(1)' } ]).container.querySelector('#author-github')).toBeNull();
    for (const bad of [ 'http://github.com/a', 'https://evilgithub.com/a', 'https://github.com.evil.org/', 'https://github.com@evil.org/', 'https://u:p@github.com/a', '', undefined, 5 ]) {
      expect(safeGithubUrl(bad), String(bad)).toBeNull();
    }
    expect(safeGithubUrl('https://www.github.com/a/b/issues/1')).toBe('https://www.github.com/a/b/issues/1');
  });

  it('shows the community contact link only when the community username is known', () => {
    const set = setup('Alice', [ { name: 'Alice', community: 'alice_1.x-y' } ]);
    const a = set.container.querySelector('#author-community');
    expect(a.getAttribute('href')).toBe('https://community.rebeltech.org/u/alice_1.x-y/summary');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(set.container.querySelector('#author-contact').textContent).toContain('To get in touch');
    cleanup();
    const plain = setup('Alice', [ { name: 'Alice' } ]);
    expect(plain.container.querySelector('#author-community')).toBeNull();
    expect(plain.container.querySelector('#author-contact')).toBeNull();
    expect(plain.container.textContent).not.toContain('To get in touch');
    cleanup();
    const bad = setup('Alice', [ { name: 'Alice', community: '../evil?x=1' } ]);
    expect(bad.container.querySelector('#author-community')).toBeNull();
    expect(bad.container.querySelector('#author-contact')).toBeNull();
    for (const name of [ '', 'a b', 'a/b', '../x', 'a@b', 'x'.repeat(41), undefined, 5 ]) {
      expect(communityUrl(name), String(name)).toBeNull();
    }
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
