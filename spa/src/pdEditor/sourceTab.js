// What the patch page's Source tab shows for each file tab (D33 (1)). No editor import: the patch page
// uses it without loading the editor chunk.
import { editorKindOf } from './eligibility';

// A file the API stores for this patch: `/api/patch/<id>/files/<name>`, alone or on any host (the same
// rule as host-owlps's storedEntry, which the editor opens; a GitHub or WordPress URL is never fetched
// by the editor, C3). Returns the stored name or null. A stored name has one to three `/`-separated
// segments (`lib/voice.pd`, docs/api.md "File names"), none starting with a dot.
const STORED = /^\/api\/patch\/([0-9a-fA-F]{24}|tmp-[0-9a-f]{32})\/files\/((?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/){0,2}[A-Za-z0-9_-][A-Za-z0-9._-]*)$/;

export function storedFileName(patch, fileUrl) {
  if (!patch || !patch._id || typeof fileUrl !== 'string') {
    return null;
  }
  let path = fileUrl.split(/[?#]/)[0];
  if (!path.startsWith('/')) {
    try {
      path = new URL(fileUrl).pathname;
    } catch (e) {
      return null;
    }
  }
  const m = STORED.exec(path);
  return m && m[1].toLowerCase() === String(patch._id).toLowerCase() ? m[2] : null;
}

// The label of a file tab: a file the API stores shows its stored name with its folders (`lib/voice.pd`), any
// other URL its last path segment.
export function fileTabLabel(fileUrl) {
  let path = String(fileUrl || '').split(/[?#]/)[0];
  if (!path.startsWith('/')) {
    try {
      path = new URL(path).pathname;
    } catch (e) {
      return baseName(fileUrl);
    }
  }
  const m = STORED.exec(path);
  return m ? m[2] : baseName(fileUrl);
}

const baseName = (fileUrl) => String(fileUrl || '').split(/[?#]/)[0].split('/').pop();

// 'editor': a .pd file the Pd editor opens (a stored file of a pd, heavy or pdlang patch);
// 'pd-drawing': any other .pd file (a GitHub or old upload URL, or a patch the editor does not open),
// drawn read-only by pd-fileutils as before; 'gen': a .gendsp drawing; 'binary': .wav or .bin, no view;
// 'code': the code view (Ace) for everything else.
export function sourceFileView(patch, fileUrl) {
  const name = baseName(fileUrl);
  if (/\.pd$/i.test(name)) {
    return editorKindOf(patch) !== null && storedFileName(patch, fileUrl) !== null ? 'editor' : 'pd-drawing';
  }
  if (/\.gendsp$/i.test(name)) {
    return 'gen';
  }
  if (/\.wav$/i.test(name) || /\.bin$/i.test(name)) {
    return 'binary';
  }
  return 'code';
}

export const UNSAVED_WARNING = 'The Pd editor has unsaved changes. Leave and lose them?';
