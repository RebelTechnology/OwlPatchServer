import { describe, it, expect, vi } from 'vitest';
import { createNewPdPatch, checkName, NEW_PD_SOURCE, NEW_PD_FILE } from './createNewPdPatch';

// Some actions import `dispatch` from src/index.js, which renders the whole app; not wanted here.
vi.mock('../index', () => ({ dispatch: () => {} }));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const hostError = (code, message, field) => Object.assign(new Error(message), { name: 'HostError', code, field });

// A host whose storage.create is `create`; the thunk is run with a fake dispatch and state.
function run({ name = 'My new patch', loggedIn = true, create, fetchImpl } = {}) {
  const host = { storage: { create: create || vi.fn(async () => ({ id: 'abc123', name })) } };
  const fetchFake = fetchImpl || vi.fn(async () => json({ result: { _id: 'abc123', seoName: 'my-new-patch' } }));
  const hostFactory = vi.fn(() => host);
  const getState = () => ({ currentUser: { loggedIn } });
  const promise = createNewPdPatch(name, { hostFactory, fetchImpl: fetchFake })(() => {}, getState);
  return { promise, host, hostFactory, fetchFake };
}

describe('createNewPdPatch', () => {
  it('creates one main.pd with an empty canvas, resolves the seoName by id and gives the editor path', async () => {
    const { promise, host, fetchFake } = run();
    await expect(promise).resolves.toEqual({ id: 'abc123', seoName: 'my-new-patch', path: '/patch/my-new-patch/editor' });
    expect(host.storage.create).toHaveBeenCalledTimes(1);
    const set = host.storage.create.mock.calls[0][0];
    expect(set.name).toBe('My new patch');
    expect(set.main).toBe(NEW_PD_FILE);
    expect(set.files).toHaveLength(1);
    expect(set.files[0].name).toBe('main.pd');
    expect(new TextDecoder().decode(set.files[0].bytes)).toBe('#N canvas 0 50 450 300 12;\n');
    expect(NEW_PD_SOURCE).toBe('#N canvas 0 50 450 300 12;\n');
    expect(fetchFake).toHaveBeenCalledTimes(1);
    expect(fetchFake.mock.calls[0][0]).toBe('/api/patch/abc123');
  });

  it('trims the name', async () => {
    const { promise, host } = run({ name: '  padded  ' });
    await promise;
    expect(host.storage.create.mock.calls[0][0].name).toBe('padded');
  });

  it.each([['empty', ''], ['blank', '   '], ['too long', 'x'.repeat(256)]])(
    'refuses a %s name before anything is sent, as a name error',
    async (_, name) => {
      const { promise, host } = run({ name });
      await expect(promise).rejects.toMatchObject({ code: 'invalid', field: 'name' });
      expect(host.storage.create).not.toHaveBeenCalled();
    }
  );

  it('accepts 255 characters', () => {
    expect(checkName('x'.repeat(255))).toHaveLength(255);
  });

  it('shows a taken name as a name error', async () => {
    const create = vi.fn(async () => {
      throw hostError('invalid', 'POST /patches: Patch name already taken.', 'name');
    });
    const { promise, fetchFake } = run({ create });
    await expect(promise).rejects.toMatchObject({ code: 'invalid', field: 'name', message: 'Patch name already taken.' });
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it('signed out: refuses with code unauthorized and calls nothing', async () => {
    const { promise, hostFactory, host, fetchFake } = run({ loggedIn: false });
    await expect(promise).rejects.toMatchObject({ code: 'unauthorized' });
    expect(hostFactory).not.toHaveBeenCalled();
    expect(host.storage.create).not.toHaveBeenCalled();
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it('a session that ended maps unauthorized to the sign-in message', async () => {
    const create = vi.fn(async () => {
      throw hostError('unauthorized', 'POST /uploads: Not logged in');
    });
    await expect(run({ create }).promise).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('a create failure keeps its message and has no field', async () => {
    const create = vi.fn(async () => {
      throw hostError('unavailable', 'POST /uploads: HTTP 503');
    });
    const err = await run({ create }).promise.catch((e) => e);
    expect(err.code).toBe('unavailable');
    expect(err.message).toBe('POST /uploads: HTTP 503');
    expect(err.field).toBeUndefined();
  });

  it('a created patch whose seoName cannot be read is an error that says the patch exists', async () => {
    const fetchImpl = vi.fn(async () => json({ message: 'nope' }, 500));
    const err = await run({ fetchImpl }).promise.catch((e) => e);
    expect(err.code).toBe('internal');
    expect(err.message).toMatch(/was created/);
  });
});
