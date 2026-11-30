// Which patches the Pd editor route opens (docs/pd-editor-route.md, section 3; D32). This module has
// no editor import, so the patch page can use it without loading the editor chunk.

const EDITOR_TYPES = ['pd', 'heavy', 'pdlang'];

// The path of a github entry without its query or fragment, lower-cased, for the extension test.
const entryPath = (entry) => String(entry || '').split(/[?#]/)[0].toLowerCase();

// 'pdlang' | 'pd' | null. `pd` covers the stored types `pd` and `heavy`; a patch with the API's default
// type (`cpp`) or none is a Pd patch when its first (main) entry is a .pd file, as the API decides
// compilationType on read. Anything else (faust, gen, ...) is not opened.
export function editorKindOf(patch) {
  if (!patch) {
    return null;
  }
  const type = String(patch.compilationType || '').toLowerCase();
  if (type === 'pdlang') {
    return 'pdlang';
  }
  if (EDITOR_TYPES.includes(type)) {
    return 'pd';
  }
  if (type === '' || type === 'cpp') {
    const main = Array.isArray(patch.github) ? patch.github[0] : null;
    return entryPath(main).endsWith('.pd') ? 'pd' : null;
  }
  return null;
}

export const editorPath = (patch) => '/patch/' + patch.seoName + '/editor';
