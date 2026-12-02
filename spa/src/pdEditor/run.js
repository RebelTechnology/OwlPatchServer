import { RunController, createBrowserModuleStore, createRunCompiler, inputSources, loadPlayer } from '@pd-editor/run';

// Run mode (B24 L2): the run controller of @pd-editor/run over one session's files. The compiler is the
// in-browser pdlang, whose artefact the site serves at /pdlang/ (an absolute path: the editor's page is
// /patch/<name>/editor, so the package's default would look under /patch/). Signed-in users may fall back
// to the compile proxy (`online`, D30); a signed-out visitor compiles in the browser only, since an
// anonymous online compile would be a public endpoint (D9). The player, the Worker and pdlang load on
// the first Run that compiles (the package imports them lazily, D12); nothing warms pdlang up when a page
// opens. No React here.
//
// A server without the compiler file (D37: pdlang.wasm is installed by hand, docs/install.md): /pdlang/ answers
// 404, the in-browser compiler cannot start, and the run package would compile online. Signed out it never does
// (signedInOnly below): the Run fails at once and the panel says Run is unavailable because the compiler file is
// not installed on this server (PdEditorPanel.js, runMessage).
//
// The module store (B63): the package's IndexedDB store of linked modules (database `pd-editor-modules`,
// in this browser only), one per page load, shared by every panel. A Run of a patch whose compile copy was
// compiled before by the same compiler version plays the stored module, without pdlang (26 MB) or the
// network. Signed in and signed out alike: the store is local, and an entry is keyed by the compile copy
// and the compiler's kind and version. See docs/pd-editor-route.md, "Run in the panel".
export const PDLANG_INDEX_URL = '/pdlang/version.json';

// The folder of the example sounds of the audio input select (D38): the mp3 files of spa/public/audio, served by
// this site (same origin, so the page never fetches another origin's audio). No Input is the select's default and
// the microphone is asked for only when it is chosen (the run package).
export const SOUNDS_URL = '/audio/';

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

// The store as the controller sees it, with the site's own check of the in-browser version (B58 (b), B64): a
// stored in-browser module plays only when the store's in-browser version names the pdlang build that
// /pdlang/version.json names now, so that a module of an older pdlang does not play after the site's pdlang
// was updated. The vendored run (0.1.1 and later) waits for the in-browser engine (26 MB of pdlang) to report its version
// before such a module plays, unless `confirmed('in-browser')` is true; it asks right after awaiting `off()`,
// and again when it picks the kinds to look up. So `off()` runs the check (one small no-store request) and
// `confirmed('in-browser')` is true when it matched: a store hit then needs neither pdlang nor its wait.
//
// The check runs again on every Run (every `off()`) until the engine itself has confirmed its version in this
// page load: a page left open across a pdlang update must not play the old build's modules, and a Run that
// compiled would load the new one. A failed check (another build, no answer within VERSION_CHECK_MS, an error)
// leaves the kind unconfirmed: the controller waits for the engine, whose version evicts the old entries if
// it changed. `lookup` keeps its own guard, so a stored in-browser module never plays on an unconfirmed
// version, whichever order a caller uses; it reuses the result of the check `off()` started.
export function checkedStore(store, { indexUrl = PDLANG_INDEX_URL, fetcher = (...a) => fetch(...a), say = () => {} } = {}) {
  const engineConfirmed = (kind) => typeof store.confirmed === 'function' && store.confirmed(kind) === true;
  let matched = null; // the in-browser marker the last check found the served build to be
  let pending = null; // the check the last off() started, for the lookup that follows it
  const needsCheck = () => store.version('in-browser') !== undefined && !engineConfirmed('in-browser');
  const check = async () => {
    const marker = store.version('in-browser');
    matched = null;
    if (marker === undefined) return true; // nothing stored for it
    const served = await servedPdlang(indexUrl, fetcher);
    if (sameBuild(marker, served)) {
      matched = marker;
      return true;
    }
    if (served !== null) say('The site\'s pdlang (' + served.slice(0, 12) + ') is not the one that made the stored modules (' + marker + '); compiling');
    return false;
  };
  const safeCheck = () => check().catch(() => {
    matched = null;
    return false;
  });
  return {
    async off() {
      const why = await store.off(); // the markers are read at the store's start
      if (needsCheck()) {
        pending = safeCheck();
        await pending;
      }
      return why;
    },
    async lookup(request, kinds) {
      let usable = kinds;
      if (kinds.includes('in-browser')) {
        await store.off();
        const started = pending;
        pending = null;
        if (needsCheck()) {
          const ok = (await (started || safeCheck())) && matched === store.version('in-browser');
          if (!ok) usable = kinds.filter((k) => k !== 'in-browser');
        }
      }
      return usable.length > 0 ? store.lookup(request, usable) : null;
    },
    save: (request, compiler, result) => store.save(request, compiler, result),
    noteVersion: (compiler) => store.noteVersion(compiler),
    discard: (key) => store.discard(key),
    version: (kind) => store.version(kind),
    // the engine's own confirmation, or (in-browser) this page's check of version.json naming the stored build
    confirmed: (kind) => engineConfirmed(kind)
      || (kind === 'in-browser' && matched !== null && matched === store.version('in-browser')),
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

// The code of the one error diagnostic a signed-out Run gets when the in-browser compiler cannot start: the
// run package would then compile online, and an online compile needs a sign-in (D9).
export const SIGNED_OUT_CODE = 'run-unavailable';

// The online compiler as the run package sees it: the host's compile proxy for a signed-in user; for a signed-out
// visitor no request at all (D9, D37: signed out, the in-browser compiler only), but a failed compile that says so.
// `signedIn()` is read on every call, since a sign-in reaches a panel that is open.
export function signedInOnly(online, signedIn) {
  const refused = () => ({
    ok: false,
    diagnostics: [{
      severity: 'error',
      code: SIGNED_OUT_CODE,
      message: 'Run unavailable: the in-browser compiler could not start, and compiling online needs a sign-in.',
      notes: [],
      file: null,
      line: null,
      column: null,
      box: null,
    }],
  });
  return {
    compile: (request, options) => (signedIn() ? online.compile(request, options) : Promise.resolve(refused())),
    info: (options) => (signedIn()
      ? online.info(options)
      : Promise.reject(new Error('compiling online needs a sign-in'))),
  };
}

// `{ source, online, signedIn, say, print, modules? }` -> `{ controller, chooser, setSignedIn(), dispose() }`.
// `modules`: the module store's owner (createPageModules); default the page's. The panel takes another
// factory as a prop, so its tests use a fake controller.
export function createRun({ source, online, signedIn, say, print, modules = thePageModules() }) {
  let isSignedIn = signedIn === true;
  const compiler = createRunCompiler({
    online: signedInOnly(online, () => isSignedIn),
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
    inputSources: inputSources({ soundsUrl: SOUNDS_URL }),
    say,
    print,
  });
  return {
    controller,
    chooser: compiler,
    setSignedIn: (value) => {
      isSignedIn = value === true;
      compiler.setChoice(isSignedIn ? 'auto' : 'in-browser');
    },
    dispose: () => {
      attached.detach();
      controller.dispose();
      compiler.dispose();
    },
  };
}
