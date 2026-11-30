import { createOwlPatchServerHost } from '@pd-editor/host-owlps';
import newDialog from '../actions/newDialog';
import closeDialog from '../actions/closeDialog';

// The compile proxy (D30): same-origin, session cookie, signed-in users only.
export const COMPILE_BASE_URL = '/api/compile/';

// Shows an editor notification in the SPA's dialog. Returns the function that removes it, which
// closes the dialog only while it still shows this message (a later dialog is left alone).
export function dialogNotifier(dispatch, getDialog) {
  return (notification) => {
    const { level, message, detail } = notification;
    const isError = level === 'error';
    const header = message;
    dispatch(newDialog({
      header,
      isError,
      tabs: [{ header: level, isError, contents: detail || message }],
    }));
    return () => {
      const current = getDialog ? getDialog() : null;
      if (!getDialog || (current && current.isOpen && current.header === header)) {
        dispatch(closeDialog());
      }
    };
  };
}

// The editor's host over the SPA's session: the API at /api with the opl_session cookie
// (`credentials: same-origin`, and X-Requested-With on writes, both done by host-owlps), the compile
// proxy at /api/compile/, and notifications in the SPA's dialog. `options` override for tests
// (`fetch`, `apiBase`, `navigate`, `compiler`).
export function createPdEditorHost({ dispatch, getDialog, ...options }) {
  return createOwlPatchServerHost({
    apiBase: '/api',
    compileBaseUrl: COMPILE_BASE_URL,
    notify: dialogNotifier(dispatch, getDialog),
    ...options,
  });
}
