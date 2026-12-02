import { createPdEditorHost } from './host';
import { editorPath } from './eligibility';

// "New Pd patch" (B24 L4, docs/pd-editor-route.md section 6): one new, unpublished pdlang patch with one file,
// main.pd, through host.storage.create (the host does POST /uploads, then POST /patches), then the editor.
export const NEW_PD_FILE = 'main.pd';
export const NEW_PD_SOURCE = '#N canvas 0 50 450 300 12;\n';
export const NAME_MAX = 255;

// A failure the dialog shows: `field` is 'name' for a name the API refused (a taken name), else absent.
export class NewPdPatchError extends Error {
  constructor(code, message, field) {
    super(message);
    this.name = 'NewPdPatchError';
    this.code = code;
    if (field) {
      this.field = field;
    }
  }
}

const TAKEN = 'Patch name already taken.';

// The name's own checks, before anything is sent. Returns the trimmed name, or throws a name error.
export function checkName(raw) {
  const name = String(raw === undefined || raw === null ? '' : raw).trim();
  if (name === '' || name.length > NAME_MAX) {
    throw new NewPdPatchError('invalid', 'A patch name has 1 to ' + NAME_MAX + ' characters.', 'name');
  }
  return name;
}

// host.storage.create answers a PatchSet without the seoName, which the editor route needs, so one GET of
// the patch by id gives it.
async function seoNameOf(id, fetchImpl) {
  const response = await fetchImpl('/api/patch/' + encodeURIComponent(id), { credentials: 'same-origin' });
  let body = null;
  try {
    body = await response.json();
  } catch (e) {
    body = null;
  }
  const seoName = body && body.result && body.result.seoName;
  if (response.status !== 200 || typeof seoName !== 'string' || seoName === '') {
    throw new NewPdPatchError('internal', 'The patch was created, but its page could not be found. Look for it in My Patches.');
  }
  return seoName;
}

// A thunk: `dispatch(createNewPdPatch(name, { hostFactory, fetchImpl }))` resolves to the new patch's
// `{ id, seoName, path }` and rejects with a NewPdPatchError (`code`, `message`, and `field` 'name' for a
// name the API refused). Signed out it rejects with code 'unauthorized' and calls nothing.
export const createNewPdPatch = (rawName, { hostFactory, fetchImpl } = {}) => async (dispatch, getState) => {
  const { currentUser } = getState();
  if (!currentUser || currentUser.loggedIn !== true) {
    throw new NewPdPatchError('unauthorized', 'Sign in to create a patch.');
  }
  const name = checkName(rawName);
  const host = (hostFactory || ((d) => createPdEditorHost({ dispatch: d })))(dispatch);
  const doFetch = fetchImpl || ((...args) => window.fetch(...args));
  let set;
  try {
    set = await host.storage.create({
      name,
      main: NEW_PD_FILE,
      files: [{ name: NEW_PD_FILE, bytes: new TextEncoder().encode(NEW_PD_SOURCE) }],
    });
  } catch (e) {
    const message = e && e.message ? String(e.message) : 'The patch could not be created.';
    if (e && e.code === 'invalid') {
      throw new NewPdPatchError('invalid', message.includes(TAKEN) ? TAKEN : message, e.field === 'name' ? 'name' : undefined);
    }
    if (e && (e.code === 'unauthorized' || e.code === 'forbidden')) {
      throw new NewPdPatchError('unauthorized', 'Sign in to create a patch.');
    }
    throw new NewPdPatchError((e && e.code) || 'internal', message);
  }
  const seoName = await seoNameOf(set.id, doFetch);
  return { id: set.id, seoName, path: editorPath({ seoName }) };
};
