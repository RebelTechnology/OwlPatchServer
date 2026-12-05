import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ProfileForm } from './ProfileForm';

// The edit form on My Patches: prefilled from the signed-in user, saves through the actions
// (which call the API), shows what the API answers, and renders the user's text as text.

vi.mock('../../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const user = (extra = {}) => ({ loggedIn: true, ID: 7, display_name: 'Alice', blurb: '', website: '', soundcloud: '', bandcamp: '', github: '', community: '', avatarUrl: null, ...extra });
const setup = (currentUser = user(), props = {}) => {
  const actions = {
    saveProfile: vi.fn(() => Promise.resolve({ ok: true })),
    uploadAvatar: vi.fn(() => Promise.resolve({ ok: true })),
    removeAvatar: vi.fn(() => Promise.resolve({ ok: true })),
    ...props
  };
  const view = render(<ProfileForm currentUser={currentUser} {...actions} />);
  return { ...view, ...actions };
};

describe('ProfileForm', () => {
  it('shows the profile of the user in the fields', () => {
    const { container } = setup(user({ blurb: 'Hello <b>there</b>', website: 'https://example.com' }));
    expect(container.querySelector('#profile-blurb').value).toBe('Hello <b>there</b>');
    expect(container.querySelector('#profile-website').value).toBe('https://example.com');
    expect(container.querySelector('b')).toBeNull();
  });

  it('limits the length of the fields and says how much of the blurb is used', () => {
    const { container, getByText } = setup(user({ blurb: 'abc' }));
    expect(container.querySelector('#profile-blurb').getAttribute('maxlength')).toBe('500');
    expect(container.querySelector('#profile-website').getAttribute('maxlength')).toBe('255');
    expect(getByText('3 / 500')).toBeTruthy();
  });

  it('saves the blurb and the website for the user', async () => {
    const { container, saveProfile, findByRole } = setup();
    fireEvent.change(container.querySelector('#profile-blurb'), { target: { value: 'I make delays' } });
    fireEvent.change(container.querySelector('#profile-website'), { target: { value: 'https://example.com/me' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect(saveProfile).toHaveBeenCalledWith(7, { blurb: 'I make delays', website: 'https://example.com/me', soundcloud: '', bandcamp: '', github: '', community: '' });
    expect((await findByRole('status')).textContent).toBe('Profile saved.');
  });

  it('has a community username input, prefilled, that saves the name', async () => {
    const { container, saveProfile } = setup(user({ community: 'alice_1' }));
    expect(container.querySelector('#profile-community').value).toBe('alice_1');
    expect(container.querySelector('#profile-community').getAttribute('maxlength')).toBe('40');
    fireEvent.change(container.querySelector('#profile-community'), { target: { value: 'alice.b-2' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect(saveProfile).toHaveBeenCalledWith(7, expect.objectContaining({ community: 'alice.b-2' }));
  });

  it('has a GitHub input, prefilled, that saves the link', async () => {
    const { container, saveProfile } = setup(user({ github: 'https://github.com/alice' }));
    expect(container.querySelector('#profile-github').value).toBe('https://github.com/alice');
    fireEvent.change(container.querySelector('#profile-github'), { target: { value: 'https://github.com/alice/delays' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect(saveProfile).toHaveBeenCalledWith(7, expect.objectContaining({ github: 'https://github.com/alice/delays' }));
  });

  it('has SoundCloud and Bandcamp inputs beside the website, prefilled, and saves them', async () => {
    const { container, saveProfile, findByRole } = setup(user({ soundcloud: 'https://soundcloud.com/alice' }));
    const ids = [ ...container.querySelectorAll('input[type=url]') ].map(i => i.id);
    expect(ids).toEqual([ 'profile-website', 'profile-soundcloud', 'profile-bandcamp', 'profile-github' ]);
    expect(container.querySelector('#profile-soundcloud').value).toBe('https://soundcloud.com/alice');
    expect(container.querySelector('#profile-bandcamp').value).toBe('');
    expect(container.querySelector('#profile-bandcamp').getAttribute('maxlength')).toBe('255');
    fireEvent.change(container.querySelector('#profile-bandcamp'), { target: { value: 'https://alice.bandcamp.com' } });
    fireEvent.change(container.querySelector('#profile-soundcloud'), { target: { value: '' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect(saveProfile).toHaveBeenCalledWith(7, { blurb: '', website: '', soundcloud: '', bandcamp: 'https://alice.bandcamp.com', github: '', community: '' });
    expect((await findByRole('status')).textContent).toBe('Profile saved.');
  });

  it('shows the validation error for a SoundCloud link', async () => {
    const message = 'The SoundCloud link must be an https:// URL on soundcloud.com.';
    const { container, findByRole } = setup(user(), { saveProfile: vi.fn(() => Promise.resolve({ ok: false, message, field: 'soundcloud' })) });
    fireEvent.change(container.querySelector('#profile-soundcloud'), { target: { value: 'http://soundcloud.com/a' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect((await findByRole('alert')).textContent).toBe(message);
  });

  it('shows the error the API answers', async () => {
    const { container, findByRole } = setup(user(), { saveProfile: vi.fn(() => Promise.resolve({ ok: false, message: 'The website must be a URL starting with http:// or https://.' })) });
    fireEvent.click(container.querySelector('#profile-save'));
    expect((await findByRole('alert')).textContent).toMatch(/must be a URL/);
  });

  it('uploads a chosen avatar image', async () => {
    const { container, uploadAvatar, findByRole } = setup();
    const file = new File([ 'x' ], 'me.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('#profile-avatar-input'), { target: { files: [ file ] } });
    expect(uploadAvatar).toHaveBeenCalledWith(7, file);
    expect((await findByRole('status')).textContent).toBe('Avatar saved.');
  });

  it('shows the avatar with a remove button only when there is one', async () => {
    const without = setup();
    expect(without.container.querySelector('img.profile-avatar')).toBeNull();
    expect(without.container.querySelector('#profile-avatar-remove')).toBeNull();
    cleanup();
    const { container, removeAvatar } = setup(user({ avatarUrl: '/api/users/7/avatar?v=abc' }));
    expect(container.querySelector('img.profile-avatar').getAttribute('src')).toBe('/api/users/7/avatar?v=abc');
    fireEvent.click(container.querySelector('#profile-avatar-remove'));
    await waitFor(() => expect(removeAvatar).toHaveBeenCalledWith(7));
  });
});
