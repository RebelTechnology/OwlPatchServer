import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ProfileForm } from './ProfileForm';

// The profile box on My Patches: read-only text on load, the edit form after Edit, prefilled from the signed-in user, saves through the actions
// (which call the API), shows what the API answers, and renders the user's text as text.

vi.mock('../../index', () => ({ dispatch: () => {} }));

afterEach(cleanup);

const user = (extra = {}) => ({ loggedIn: true, ID: 7, display_name: 'Alice', blurb: '', website: '', avatarUrl: null, ...extra });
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

const edit = view => fireEvent.click(view.container.querySelector('#profile-edit'));

describe('ProfileForm', () => {
  it('is view-only on load: the profile as text, an Edit button, no form fields', () => {
    const { container, getByText } = setup(user({ blurb: 'Hello <b>there</b>', website: 'https://example.com', avatarUrl: '/api/users/7/avatar?v=1' }));
    expect(container.querySelector('#profile-view-blurb').textContent).toBe('Hello <b>there</b>');
    expect(container.querySelector('#profile-view-blurb b')).toBeNull();
    expect(container.querySelector('#profile-view-website').textContent).toBe('https://example.com');
    expect(container.querySelector('img.profile-avatar').getAttribute('src')).toBe('/api/users/7/avatar?v=1');
    expect(getByText('Edit').id).toBe('profile-edit');
    expect(container.querySelector('form, input, textarea, #profile-save')).toBeNull();
  });

  it('says so when nothing is set', () => {
    const { container } = setup();
    expect(container.querySelector('#profile-view-blurb').textContent).toMatch(/No text/);
    expect(container.querySelector('#profile-view-website').textContent).toMatch(/No website/);
    expect(container.querySelector('.profile-avatar-empty')).not.toBeNull();
  });

  it('Edit turns the box into the form, prefilled with the profile', () => {
    const view = setup(user({ blurb: 'Hello <b>there</b>', website: 'https://example.com' }));
    edit(view);
    const { container } = view;
    expect(container.querySelector('#profile-view')).toBeNull();
    expect(container.querySelector('#profile-blurb').value).toBe('Hello <b>there</b>');
    expect(container.querySelector('#profile-website').value).toBe('https://example.com');
    expect(container.querySelector('b')).toBeNull();
  });

  it('has no SoundCloud, Bandcamp, GitHub or community fields', () => {
    const view = setup(user({ soundcloud: 'https://soundcloud.com/a', community: 'alice' }));
    edit(view);
    const ids = [ ...view.container.querySelectorAll('input, textarea') ].map(i => i.id);
    expect(ids).toEqual([ 'profile-avatar-input', 'profile-blurb', 'profile-website' ]);
    expect(view.container.textContent).not.toMatch(/SoundCloud|Bandcamp|GitHub|Community/i);
  });

  it('Cancel goes back to the text without saving', () => {
    const view = setup(user({ blurb: 'Old' }));
    edit(view);
    fireEvent.change(view.container.querySelector('#profile-blurb'), { target: { value: 'Unsaved' } });
    fireEvent.click(view.container.querySelector('#profile-cancel'));
    expect(view.saveProfile).not.toHaveBeenCalled();
    expect(view.container.querySelector('#profile-view-blurb').textContent).toBe('Old');
    edit(view);
    expect(view.container.querySelector('#profile-blurb').value).toBe('Old');
  });

  it('limits the length of the fields and says how much of the blurb is used', () => {
    const view = setup(user({ blurb: 'abc' }));
    edit(view);
    const { container, getByText } = view;
    expect(container.querySelector('#profile-blurb').getAttribute('maxlength')).toBe('500');
    expect(container.querySelector('#profile-website').getAttribute('maxlength')).toBe('255');
    expect(getByText('3 / 500')).toBeTruthy();
  });

  it('saves the blurb and the website only, then shows the text again', async () => {
    const view = setup();
    edit(view);
    const { container, saveProfile, findByRole } = view;
    fireEvent.change(container.querySelector('#profile-blurb'), { target: { value: 'I make delays' } });
    fireEvent.change(container.querySelector('#profile-website'), { target: { value: 'https://example.com/me' } });
    fireEvent.click(container.querySelector('#profile-save'));
    expect(saveProfile).toHaveBeenCalledWith(7, { blurb: 'I make delays', website: 'https://example.com/me' });
    expect((await findByRole('status')).textContent).toBe('Profile saved.');
    expect(container.querySelector('#profile-view')).not.toBeNull();
    expect(container.querySelector('#profile-form')).toBeNull();
  });

  it('shows the error the API answers and stays in the form', async () => {
    const view = setup(user(), { saveProfile: vi.fn(() => Promise.resolve({ ok: false, message: 'The website must be a URL starting with http:// or https://.' })) });
    edit(view);
    fireEvent.click(view.container.querySelector('#profile-save'));
    expect((await view.findByRole('alert')).textContent).toMatch(/must be a URL/);
    expect(view.container.querySelector('#profile-form')).not.toBeNull();
  });

  it('uploads a chosen avatar image', async () => {
    const view = setup();
    edit(view);
    const file = new File([ 'x' ], 'me.png', { type: 'image/png' });
    fireEvent.change(view.container.querySelector('#profile-avatar-input'), { target: { files: [ file ] } });
    expect(view.uploadAvatar).toHaveBeenCalledWith(7, file);
    expect((await view.findByRole('status')).textContent).toBe('Avatar saved.');
  });

  it('offers to remove the avatar, in the form, only when there is one', async () => {
    const without = setup();
    edit(without);
    expect(without.container.querySelector('#profile-avatar-remove')).toBeNull();
    cleanup();
    const view = setup(user({ avatarUrl: '/api/users/7/avatar?v=abc' }));
    expect(view.container.querySelector('#profile-avatar-remove')).toBeNull();
    edit(view);
    fireEvent.click(view.container.querySelector('#profile-avatar-remove'));
    await waitFor(() => expect(view.removeAvatar).toHaveBeenCalledWith(7));
  });
});
