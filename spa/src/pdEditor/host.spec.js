import { describe, it, expect, vi } from 'vitest';
import { createPdEditorHost, dialogNotifier, COMPILE_BASE_URL } from './host';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('createPdEditorHost', () => {
  it('is a host interface 1.1.0 host with storage, identity, notifications and a compiler', () => {
    const host = createPdEditorHost({ dispatch: () => {}, fetch: async () => json({}) });
    expect(host.interfaceVersion).toBe('1.1.0');
    expect(host.name).toBe('owlpatchserver');
    expect(host.storage.limits).toEqual({ flatNames: false, maxFileBytes: 256000 });
    expect(host.identity).toBeDefined();
    expect(host.compiler).toBeDefined();
  });

  it('reads the API at /api with the session cookie', async () => {
    const seen = [];
    const fetch = async (url, init) => {
      seen.push({ url, init });
      return json({ loggedIn: false });
    };
    const host = createPdEditorHost({ dispatch: () => {}, fetch });
    expect(await host.identity.current()).toBe(null);
    expect(seen[0].url).toBe('/api/me');
    expect(seen[0].init.credentials).toBe('same-origin');
  });

  it('compiles through /api/compile/ with credentials and X-Requested-With', async () => {
    expect(COMPILE_BASE_URL).toBe('/api/compile/');
    const seen = [];
    const fetch = async (url, init) => {
      seen.push({ url, init });
      return json({ message: 'sign in' }, 401);
    };
    const host = createPdEditorHost({ dispatch: () => {}, fetch });
    const files = [{ name: 'main.pd', bytes: new TextEncoder().encode('#N canvas 0 50 450 300 12;\n') }];
    await expect(host.compiler.compile({ files, main: 'main.pd', mode: 'pdlang' })).rejects.toMatchObject({
      name: 'HostError',
    });
    const post = seen.find((s) => s.init.method === 'POST');
    expect(post.url).toBe('/api/compile/compile');
    expect(post.init.credentials).toBe('same-origin');
    expect(post.init.headers['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('starts sign-in with a return path through the navigate option', async () => {
    const navigate = vi.fn();
    const host = createPdEditorHost({ dispatch: () => {}, fetch: async () => json({}), navigate });
    await host.identity.signIn({ returnTo: '/patch/a/editor' });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][0]).toContain('/api/login?provider=');
    expect(decodeURIComponent(navigate.mock.calls[0][0])).toContain('returnTo=/patch/a/editor');
  });

  it('shows a notification in the SPA dialog', () => {
    const dispatch = vi.fn();
    const host = createPdEditorHost({ dispatch, fetch: async () => json({}) });
    host.notifications.notify({ level: 'error', message: 'Not saved', detail: 'The file is too large.' });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'NEW_DIALOG',
      dialog: {
        header: 'Not saved',
        isError: true,
        tabs: [{ header: 'error', isError: true, contents: 'The file is too large.' }],
      },
    });
  });
});

describe('dialogNotifier', () => {
  it('dismiss closes the dialog only while it still shows the message', () => {
    const dispatch = vi.fn();
    let dialog = { isOpen: true, header: 'Compiling' };
    const notify = dialogNotifier(dispatch, () => dialog);

    const dismiss = notify({ level: 'info', message: 'Compiling' });
    dispatch.mockClear();
    dismiss();
    expect(dispatch).toHaveBeenCalledWith({ type: 'CLOSE_DIALOG' });

    const dismissOld = notify({ level: 'info', message: 'Compiling' });
    dialog = { isOpen: true, header: 'Something else' };
    dispatch.mockClear();
    dismissOld();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
