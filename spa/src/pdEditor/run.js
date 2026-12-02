import { RunController, createBrowserModuleStore, createRunCompiler, loadPlayer } from '@pd-editor/run';

// Run mode (B24 L2): the run controller of @pd-editor/run over one session's files. The compiler is the
// in-browser pdlang, whose artefact the site serves at /pdlang/ (an absolute path: the editor's page is
// /patch/<name>/editor, so the package's default would look under /patch/). Signed-in users may fall back
// to the compile proxy (`online`, D30); a signed-out visitor compiles in the browser only, since an
// anonymous online compile would be a public endpoint (D9). The player, the Worker and pdlang load on
// the first Run that compiles (the package imports them lazily, D12); nothing warms pdlang up when a page
// opens. No React here.
//
// The module store (B63): the package's IndexedDB store of linked modules (database `pd-editor-modules`,
// in this browser only), one per page load, shared by every panel. A Run of a patch whose compile copy was
// compiled before by the same compiler version plays the stored module, without pdlang (26 MB) or the
// network. Signed in and signed out alike: the store is local, and an entry is keyed by the compile copy
// and the compiler's kind and version. See docs/pd-editor-route.md, "Run in the panel".
export const PDLANG_INDEX_URL = '/pdlang/version.json';

const errorText = (e) => (e && e.message ? e.message : String(e));

// How long the site's version.json may take before a stored in-browser module is not used (the Run then
// compiles, which fetches it again).
export const VERSION_CHECK_MS = 1000;

// The pdlang build this page would load now: version.json's "version" (no-store), or null when it cannot be
// read in time.
async function servedPdlang(indexUrl, fetcher) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctl && ctl.abort(), VERSION_CHECK_MS);
  try {
    const res = await fetcher(indexUrl, { cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) });
    if (!res.ok) return null;
    const body = await res.json();
    return body && typeof body.version === 'string' && body.version !== '' ? body.version : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Whether the version the store holds for the in-browser compiler is the pdlang this page would load. The
// engine reports `pdlang version <x> (<first 12 characters of the build's version>)`, the build being
// version.json's "version" when it started (compile-worker.ts), so the marker names the build.
export function sameBuild(marker, served) {
  return typeof marker === 'string' && typeof served === 'string' && served !== '' && marker.endsWith('(' + served.slice(0, 12) + ')');
}

// The store as the controller sees it, with one check before a lookup: a stored in-browser module plays
// only when the store's in-browser version names the pdlang build that /pdlang/version.json names now, so
// that a module of an older pdlang does not play after the site's pdlang was updated (B58 (b)). The check
// costs one small no-store request instead of starting pdlang (the vendored run 0.1.0 does not wait for
// pdlang's version itself). A failed check is a miss for the in-browser kind: the Run compiles, and the
// started compiler's version evicts the old entries.
export function checkedStore(store, { indexUrl = PDLANG_INDEX_URL, fetcher = (...a) => fetch(...a), say = () => {} } = {}) {
  const inBrowserUsable = async () => {
    await store.off();
    const marker = store.version('in-browser');
    if (marker === undefined) return true; // nothing stored for it
    const served = await servedPdlang(indexUrl, fetcher);
    if (sameBuild(marker, served)) return true;
    if (served !== null) say('The site\'s pdlang (' + served.slice(0, 12) + ') is not the one that made the stored modules (' + marker + '); compiling');
    return false;
  };
  return {
    async lookup(request, kinds) {
      let usable = kinds;
      if (kinds.includes('in-browser')) {
        const ok = await inBrowserUsable().catch(() => false);
        if (!ok) usable = kinds.filter((k) => k !== 'in-browser');
      }
      return usable.length > 0 ? store.lookup(request, usable) : null;
    },
    save: (request, compiler, result) => store.save(request, compiler, result),
    noteVersion: (compiler) => store.noteVersion(compiler),
    discard: (key) => store.discard(key),
    off: () => store.off(),
    version: (kind) => store.version(kind),
    // a later run package asks this before a lookup (and then waits for pdlang itself); run 0.1.0 does not
    confirmed: (kind) => (typeof store.confirmed === 'function' ? store.confirmed(kind) : false),
    usage: () => store.usage(),
    get hits() { return store.hits; },
    get misses() { return store.misses; },
  };
}

// The page's module store, made when the first panel asks (opening IndexedDB, nothing from the network).
// Its problems (off, a write that failed, a broken entry) go to the Console of every attached panel as
// info; a store that cannot be made is none, and every Run compiles.
export function createPageModules({ make = createBrowserModuleStore, indexUrl = PDLANG_INDEX_URL, fetcher } = {}) {
  const listeners = new Set();
  const tell = (text) => {
    for (const say of [...listeners]) say('info', text);
  };
  let store; // undefined: not made yet
  const get = () => {
    if (store !== undefined) return store;
    try {
      const made = make({ onProblem: tell });
      store = made ? checkedStore(made, { indexUrl, ...(fetcher ? { fetcher } : {}), say: tell }) : null;
    } catch (e) {
      store = null;
      tell('The module store is off (' + errorText(e) + '); every Run compiles');
    }
    return store;
  };
  return {
    attach(say) {
      listeners.add(say);
      return { store: get(), detach: () => listeners.delete(say) };
    },
  };
}

let pageModules = null;
const thePageModules = () => {
  if (pageModules === null) pageModules = createPageModules();
  return pageModules;
};

// `{ source, online, signedIn, say, print, modules? }` -> `{ controller, chooser, setSignedIn(), dispose() }`.
// `modules`: the module store's owner (createPageModules); default the page's. The panel takes another
// factory as a prop, so its tests use a fake controller.
export function createRun({ source, online, signedIn, say, print, modules = thePageModules() }) {
  const compiler = createRunCompiler({
    online,
    indexUrl: PDLANG_INDEX_URL,
    choice: signedIn ? 'auto' : 'in-browser',
    say: (level, text) => say(level, text),
  });
  const attached = modules.attach(say);
  const controller = new RunController({
    source,
    compiler,
    chooser: compiler,
    createPlayer: loadPlayer,
    moduleStore: attached.store,
    say,
    print,
  });
  return {
    controller,
    chooser: compiler,
    setSignedIn: (value) => compiler.setChoice(value ? 'auto' : 'in-browser'),
    dispose: () => {
      attached.detach();
      controller.dispose();
      compiler.dispose();
    },
  };
}
