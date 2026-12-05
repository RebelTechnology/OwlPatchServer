import { describe, it, expect, afterEach, vi } from 'vitest';
import { saveProfile, uploadAvatar, removeAvatar } from './saveProfile';

// The profile actions call the API with the session cookie and X-Requested-With, and put what it answers in currentUser.

const answer = (status, json) => vi.fn(() => Promise.resolve({ status, json: () => Promise.resolve(json) }));
afterEach(() => vi.unstubAllGlobals());

describe('profile actions', () => {
  it('PUTs the blurb and website and updates the current user', async () => {
    const fetch = answer(200, { success: true, result: { community: 'alice', github: 'https://github.com/a', blurb: 'Hi', website: 'https://example.com', soundcloud: 'https://soundcloud.com/a', avatarUrl: '/api/users/7/avatar?v=1' } });
    vi.stubGlobal('fetch', fetch);
    const dispatch = vi.fn();
    const result = await saveProfile(7, { blurb: 'Hi', website: 'https://example.com', soundcloud: 'https://soundcloud.com/a', bandcamp: '', github: 'https://github.com/a', community: 'alice' })(dispatch);
    const [ url, options ] = fetch.mock.calls[0];
    expect(url).toMatch(/\/users\/7\/profile$/);
    expect(options.method).toBe('PUT');
    expect(options.headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(options.credentials).toBe('include');
    expect(JSON.parse(options.body)).toEqual({ blurb: 'Hi', website: 'https://example.com', soundcloud: 'https://soundcloud.com/a', bandcamp: '', github: 'https://github.com/a', community: 'alice' });
    expect(result).toEqual({ ok: true });
    expect(dispatch).toHaveBeenCalledWith({ type: 'RECEIVE_CURRENT_USER', user: { blurb: 'Hi', website: 'https://example.com', soundcloud: 'https://soundcloud.com/a', bandcamp: '', github: 'https://github.com/a', community: 'alice', avatarUrl: '/api/users/7/avatar?v=1' } });
  });

  it('reports an API error and leaves the current user alone', async () => {
    vi.stubGlobal('fetch', answer(400, { success: false, status: 400, field: 'website', message: 'The website must be a URL.' }));
    const dispatch = vi.fn();
    const result = await saveProfile(7, { blurb: '', website: 'nope' })(dispatch);
    expect(result).toEqual({ ok: false, message: 'The website must be a URL.', field: 'website' });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('refuses an avatar of the wrong type or size without calling the API', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const dispatch = vi.fn();
    expect((await uploadAvatar(7, new File([ 'x' ], 'a.svg', { type: 'image/svg+xml' }))(dispatch)).ok).toBe(false);
    expect((await uploadAvatar(7, new File([ new Uint8Array(200001) ], 'a.png', { type: 'image/png' }))(dispatch)).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('POSTs the avatar as multipart and DELETEs it', async () => {
    const fetch = answer(200, { success: true, result: {} });
    vi.stubGlobal('fetch', fetch);
    const dispatch = vi.fn();
    await uploadAvatar(7, new File([ 'x' ], 'a.png', { type: 'image/png' }))(dispatch);
    expect(fetch.mock.calls[0][1].method).toBe('POST');
    expect(fetch.mock.calls[0][1].body.get('avatar').name).toBe('a.png');
    await removeAvatar(7)(dispatch);
    expect(fetch.mock.calls[1][1].method).toBe('DELETE');
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'RECEIVE_CURRENT_USER', user: { blurb: '', website: '', soundcloud: '', bandcamp: '', github: '', community: '', avatarUrl: null } });
  });
});
