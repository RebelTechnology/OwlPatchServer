// A new patch's uploaded files: the upload token from POST /api/uploads is kept in the form, sent
// again with later uploads and with POST /api/patches, so the API moves the files to the new patch.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('actions', () => ({
  compilePatch: () => ({ type: 'NOOP' }),
  cleanUpTmpPatchFiles: () => () => Promise.resolve(),
}));
vi.mock('../src/customHistory', () => ({ default: { push: vi.fn() } }));

import editPatchForm from '../src/reducers/editPatchForm';
import serverUploadPatchFiles from '../src/actions/serverUploadPatchFiles';
import serverCreateOrUpdatePatch from '../src/actions/serverCreateOrUpdatePatch';

const TOKEN = 'abcdefgh12345678';
const TMP = '/api/patch/tmp-0123456789abcdef0123456789abcdef/files/Flow.hpp';
const PATCH_ID = '6afdc398c41aea2f83ca1efd';

const jsonResponse = (body, status = 200) =>
  Promise.resolve({ status, json: () => Promise.resolve(body) });

const run = (thunk) => {
  const actions = [];
  const dispatch = (a) => (typeof a === 'function' ? a(dispatch) : (actions.push(a), a));
  return Promise.resolve(thunk(dispatch)).then(() => actions);
};

afterEach(() => vi.unstubAllGlobals());

describe('editPatchForm upload token', () => {
  it('starts empty, keeps the token of the first upload, and is cleared with the form', () => {
    let state = editPatchForm(undefined, { type: '@@INIT' });
    expect(state.fileUploadToken).toBe(null);
    state = editPatchForm(state, { type: 'PATCH_FILES_UPLOADED', files: [{ name: 'Flow.hpp', path: TMP }], fileUploadToken: TOKEN });
    expect(state.fileUploadToken).toBe(TOKEN);
    state = editPatchForm(state, { type: 'PATCH_FILES_UPLOADED', files: [{ name: 'B.hpp', path: TMP }] });
    expect(state.fileUploadToken).toBe(TOKEN);
    expect(editPatchForm(state, { type: 'CLEAR_EDIT_PATCH_FORM' }).fileUploadToken).toBe(null);
  });
});

describe('serverUploadPatchFiles', () => {
  it('sends the token to /uploads and reports the answered token', async () => {
    const fetch = vi.fn(() => jsonResponse({ fileUploadToken: TOKEN, files: [{ name: 'Flow.hpp', path: TMP, err: false }] }));
    vi.stubGlobal('fetch', fetch);
    const actions = await run(serverUploadPatchFiles([new File(['x'], 'Flow.hpp')], undefined, TOKEN));
    expect(fetch.mock.calls[0][0]).toMatch(/\/uploads$/);
    expect(fetch.mock.calls[0][1].body.get('fileUploadToken')).toBe(TOKEN);
    expect(actions.find(a => a.type === 'PATCH_FILES_UPLOADED').fileUploadToken).toBe(TOKEN);
  });

  it('uploads an existing patch\'s files to the patch, without a token', async () => {
    const fetch = vi.fn(() => jsonResponse({ files: [{ name: 'Flow.hpp', path: `/api/patch/${PATCH_ID}/files/Flow.hpp`, err: false }] }));
    vi.stubGlobal('fetch', fetch);
    await run(serverUploadPatchFiles([new File(['x'], 'Flow.hpp')], PATCH_ID, TOKEN));
    expect(fetch.mock.calls[0][0]).toMatch(new RegExp(`/patch/${PATCH_ID}/files$`));
    expect(fetch.mock.calls[0][1].body.get('fileUploadToken')).toBe(null);
  });
});

describe('serverCreateOrUpdatePatch', () => {
  it('sends the upload token with a new patch and stores the URLs the API answers', async () => {
    const saved = { _id: PATCH_ID, seoName: 'Flow', github: [`/api/patch/${PATCH_ID}/files/Flow.hpp`] };
    const fetch = vi.fn(() => jsonResponse({ patch: saved }));
    vi.stubGlobal('fetch', fetch);
    const actions = await run(serverCreateOrUpdatePatch({ name: 'Flow', github: [TMP] }, { fileUploadToken: TOKEN }));
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(fetch.mock.calls[0][1].method).toBe('POST');
    expect(body.fileUploadToken).toBe(TOKEN);
    expect(actions.find(a => a.type === 'PATCH_SAVED').patch.github).toEqual(saved.github);
  });

  it('sends no token when updating a patch', async () => {
    const saved = { _id: PATCH_ID, seoName: 'Flow', github: [] };
    const fetch = vi.fn(() => jsonResponse({ patch: saved }));
    vi.stubGlobal('fetch', fetch);
    await run(serverCreateOrUpdatePatch({ _id: PATCH_ID, name: 'Flow', github: [] }, { fileUploadToken: TOKEN }));
    expect(fetch.mock.calls[0][1].method).toBe('PUT');
    expect(JSON.parse(fetch.mock.calls[0][1].body).fileUploadToken).toBeUndefined();
  });
});
