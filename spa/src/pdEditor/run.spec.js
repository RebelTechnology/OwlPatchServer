import { describe, it, expect, vi, beforeEach } from 'vitest';

// The run package is replaced: the tests see what run.js gives the RunController and the store.
const made = vi.hoisted(() => ({ controllers: [], compilers: [] }));
vi.mock('@pd-editor/run', () => ({
  RunController: class {
    constructor(options) {
      this.options = options;
      this.dispose = vi.fn();
      made.controllers.push(this);
    }
  },
  createRunCompiler: (options) => {
    const c = { options, dispose: vi.fn(), setChoice: vi.fn() };
    made.compilers.push(c);
    return c;
  },
  loadPlayer: () => {},
  inputSources: (options = {}) => ({ sources: true, soundsUrl: options.soundsUrl ?? null }),
  createBrowserModuleStore: vi.fn(() => null),
}));

import { createRun, createPageModules, checkedStore, sameBuild, signedInOnly, PDLANG_INDEX_URL, SIGNED_OUT_CODE, VERSION_CHECK_MS, SOUNDS_URL } from './run';

const BUILD = '1234567890abcdef1234567890abcdef12345678';
const MARKER = 'pdlang version 0.0.1 (1234567890ab)';

// A ModuleStore's surface, with the in-browser version `marker` (null: none); `engine`: the kinds the engine
// itself confirmed (run 0.1.1's confirmed()).
function fakeStore(marker = MARKER, engine = []) {
  return {
    confirmed: vi.fn((kind) => engine.includes(kind)),
    off: vi.fn(async () => null),
    version: vi.fn((kind) => (kind === 'in-browser' && marker !== null ? marker : undefined)),
    lookup: vi.fn(async () => ({ key: 'k', kind: 'in-browser' })),
    save: vi.fn(async () => true),
    noteVersion: vi.fn(async () => false),
    discard: vi.fn(async () => {}),
    usage: vi.fn(async () => ({ entries: 1, bytes: 10 })),
    hits: 2,
    misses: 3,
  };
}

const served = (version, status = 200) => vi.fn(async () => ({ ok: status === 200, status, json: async () => ({ version }) }));

const args = (modules, signedIn = false) => ({
  source: { main: 'main.pd' },
  online: { compile: vi.fn() },
  signedIn,
  say: vi.fn(),
  print: vi.fn(),
  modules,
});

beforeEach(() => {
  made.controllers.length = 0;
  made.compilers.length = 0;
});

describe('createRun', () => {
  it('passes the page module store to the controller, signed out as signed in', () => {
    const store = fakeStore();
    const make = vi.fn(() => store);
    const modules = createPageModules({ make, fetcher: served(BUILD) });
    createRun(args(modules, false));
    createRun(args(modules, true));
    expect(make).toHaveBeenCalledTimes(1); // one store per page
    const [out, inn] = made.controllers.map((c) => c.options.moduleStore);
    expect(out).not.toBeNull();
    expect(out).toBe(inn);
    expect(made.compilers[0].options).toMatchObject({ indexUrl: PDLANG_INDEX_URL, choice: 'in-browser' });
    expect(made.compilers[1].options.choice).toBe('auto');
  });

  // D38: the select lists the example sounds, served by this site's own origin from spa/public/audio.
  it('gives the controller the input sources with the example sounds under /audio/', () => {
    createRun(args(createPageModules({ make: () => null })));
    expect(made.controllers[0].options.inputSources).toEqual({ sources: true, soundsUrl: SOUNDS_URL });
    expect(SOUNDS_URL).toBe('/audio/');
  });

  it("sends the store's problems to the panel's Console as info, and stops after dispose", () => {
    let onProblem = null;
    const modules = createPageModules({ make: (o) => { onProblem = o.onProblem; return fakeStore(); } });
    const a = args(modules);
    const run = createRun(a);
    onProblem('The module store is off (the browser has no IndexedDB here); every Run compiles');
    expect(a.say).toHaveBeenCalledWith('info', 'The module store is off (the browser has no IndexedDB here); every Run compiles');
    run.dispose();
    onProblem('again');
    expect(a.say).toHaveBeenCalledTimes(1);
    expect(made.controllers[0].dispose).toHaveBeenCalled();
    expect(made.compilers[0].dispose).toHaveBeenCalled();
  });

  it('logs a store that cannot be made, does not throw, and runs without one', () => {
    const modules = createPageModules({ make: () => { throw new Error('IndexedDB is broken'); } });
    const a = args(modules);
    expect(() => createRun(a)).not.toThrow();
    expect(made.controllers[0].options.moduleStore).toBeNull();
    expect(a.say).toHaveBeenCalledWith('info', 'The module store is off (IndexedDB is broken); every Run compiles');
  });

  it('runs without a store when the browser store is switched off (null)', () => {
    const modules = createPageModules({ make: () => null });
    createRun(args(modules));
    expect(made.controllers[0].options.moduleStore).toBeNull();
  });

  // D9, D37: without the compiler file the run package falls back to the online compiler; signed out it must not
  // send anything, and the Run fails at once with a diagnostic that says why (the panel then says the file is missing).
  it('never compiles online for a signed-out visitor, and does once the visitor signs in', async () => {
    const a = args(createPageModules({ make: () => null }), false);
    a.online = { compile: vi.fn(async () => ({ ok: true, diagnostics: [] })), info: vi.fn(async () => ({ version: 'v' })) };
    const run = createRun(a);
    const online = made.compilers[0].options.online;
    const r = await online.compile({ main: 'main.pd' });
    expect(r.ok).toBe(false);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toMatchObject({ severity: 'error', code: SIGNED_OUT_CODE, box: null });
    expect(r.diagnostics[0].message).toContain('Run unavailable');
    await expect(online.info()).rejects.toThrow('needs a sign-in');
    expect(a.online.compile).not.toHaveBeenCalled();
    expect(a.online.info).not.toHaveBeenCalled();

    run.setSignedIn(true);
    expect(made.compilers[0].setChoice).toHaveBeenLastCalledWith('auto');
    await expect(online.compile({ main: 'main.pd' }, { signal: null })).resolves.toEqual({ ok: true, diagnostics: [] });
    expect(a.online.compile).toHaveBeenCalledWith({ main: 'main.pd' }, { signal: null });
    await expect(online.info()).resolves.toEqual({ version: 'v' });

    run.setSignedIn(false);
    expect(made.compilers[0].setChoice).toHaveBeenLastCalledWith('in-browser');
    expect((await online.compile({ main: 'main.pd' })).diagnostics[0].code).toBe(SIGNED_OUT_CODE);
    expect(a.online.compile).toHaveBeenCalledTimes(1);
  });

  it('passes a signed-in user\'s compiles to the host\'s online compiler', async () => {
    const a = args(createPageModules({ make: () => null }), true);
    a.online = { compile: vi.fn(async () => ({ ok: true, diagnostics: [] })), info: vi.fn() };
    createRun(a);
    await made.compilers[0].options.online.compile({ main: 'main.pd' });
    expect(a.online.compile).toHaveBeenCalledTimes(1);
  });
});

describe('signedInOnly', () => {
  it('reads the sign-in state on every call', async () => {
    let inn = false;
    const online = { compile: vi.fn(async () => 'compiled'), info: vi.fn(async () => 'info') };
    const gated = signedInOnly(online, () => inn);
    expect((await gated.compile({})).ok).toBe(false);
    inn = true;
    expect(await gated.compile({})).toBe('compiled');
    expect(await gated.info()).toBe('info');
  });
});

describe('checkedStore', () => {
  const request = { main: 'main.pd' };

  it('names the same build only when the marker ends with the first 12 characters of the served version', () => {
    expect(sameBuild(MARKER, BUILD)).toBe(true);
    expect(sameBuild(MARKER, 'ffff567890abcdef')).toBe(false);
    expect(sameBuild('pdlang', BUILD)).toBe(false);
    expect(sameBuild(MARKER, null)).toBe(false);
    expect(sameBuild(undefined, BUILD)).toBe(false);
  });

  it('looks a stored in-browser module up when version.json names the build that made it', async () => {
    const store = fakeStore();
    const fetcher = served(BUILD);
    const s = checkedStore(store, { fetcher });
    expect(await s.lookup(request, ['in-browser'])).toEqual({ key: 'k', kind: 'in-browser' });
    expect(store.lookup).toHaveBeenCalledWith(request, ['in-browser']);
    expect(fetcher).toHaveBeenCalledWith(PDLANG_INDEX_URL, expect.objectContaining({ cache: 'no-store' }));
  });

  it('does not use stored in-browser modules after the site changed pdlang, and says so', async () => {
    const store = fakeStore();
    const say = vi.fn();
    const s = checkedStore(store, { fetcher: served('abcdefabcdef0000'), say });
    expect(await s.lookup(request, ['in-browser'])).toBeNull();
    expect(store.lookup).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith(expect.stringContaining('abcdefabcdef'));
    // Auto: the online kind is still looked up
    await s.lookup(request, ['in-browser', 'online']);
    expect(store.lookup).toHaveBeenCalledWith(request, ['online']);
  });

  it('treats a version.json that fails or cannot be fetched as a miss for the in-browser kind', async () => {
    for (const fetcher of [served(BUILD, 404), vi.fn(async () => { throw new Error('offline'); })]) {
      const store = fakeStore();
      const s = checkedStore(store, { fetcher });
      expect(await s.lookup(request, ['in-browser'])).toBeNull();
      expect(store.lookup).not.toHaveBeenCalled();
    }
  });

  it('asks nothing of the network when nothing in-browser is stored, or only online modules are asked for', async () => {
    const fetcher = served(BUILD);
    const empty = fakeStore(null);
    await checkedStore(empty, { fetcher }).lookup(request, ['in-browser']);
    expect(empty.lookup).toHaveBeenCalledWith(request, ['in-browser']);
    const store = fakeStore();
    await checkedStore(store, { fetcher }).lookup(request, ['online']);
    expect(store.lookup).toHaveBeenCalledWith(request, ['online']);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('passes the rest of the store through', async () => {
    const store = fakeStore();
    const s = checkedStore(store, { fetcher: served(BUILD) });
    const id = { kind: 'in-browser', version: MARKER };
    await s.save(request, id, { wasm: new Uint8Array(1), diagnostics: [] });
    await s.noteVersion(id);
    await s.discard('k');
    expect(store.save).toHaveBeenCalledWith(request, id, { wasm: new Uint8Array(1), diagnostics: [] });
    expect(store.noteVersion).toHaveBeenCalledWith(id);
    expect(store.discard).toHaveBeenCalledWith('k');
    expect(await s.usage()).toEqual({ entries: 1, bytes: 10 });
    expect([s.hits, s.misses, s.version('in-browser')]).toEqual([2, 3, MARKER]);
    expect(s.confirmed('online')).toBe(false);
    store.confirmed = vi.fn(() => true);
    expect(s.confirmed('online')).toBe(true);
    expect(s.confirmed('in-browser')).toBe(true);
    expect(await s.off()).toBeNull();
  });
});

// run 0.1.1's order (controller #confirmStoredVersions and #usableKinds): await off(), ask confirmed('in-browser')
// synchronously, then look up the kinds it allows.
async function controllerRun(s, request, kinds) {
  await s.off();
  const usable = kinds.filter((k) => k !== 'in-browser' || s.confirmed('in-browser') || s.version('in-browser') === undefined);
  return { confirmed: s.confirmed('in-browser'), hit: await s.lookup(request, usable) };
}

describe('checkedStore confirmation (B64)', () => {
  const request = { main: 'main.pd' };

  it('confirms the in-browser kind after off() when version.json names the stored build, with one request', async () => {
    const store = fakeStore();
    const fetcher = served(BUILD);
    const s = checkedStore(store, { fetcher });
    expect(s.confirmed('in-browser')).toBe(false); // nothing checked yet
    const r = await controllerRun(s, request, ['in-browser']);
    expect(r.confirmed).toBe(true);
    expect(r.hit).toEqual({ key: 'k', kind: 'in-browser' });
    expect(store.lookup).toHaveBeenCalledWith(request, ['in-browser']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(s.confirmed('online')).toBe(false);
  });

  it('does not confirm on another build, and the lookup leaves the in-browser kind out', async () => {
    const store = fakeStore();
    const say = vi.fn();
    const s = checkedStore(store, { fetcher: served('abcdefabcdef0000'), say });
    const r = await controllerRun(s, request, ['in-browser', 'online']);
    expect(r.confirmed).toBe(false);
    expect(store.lookup).toHaveBeenCalledWith(request, ['online']);
    expect(say).toHaveBeenCalledWith(expect.stringContaining('abcdefabcdef'));
  });

  it('does not confirm when version.json fails or cannot be fetched', async () => {
    for (const fetcher of [served(BUILD, 404), served(''), vi.fn(async () => { throw new Error('offline'); })]) {
      const store = fakeStore();
      const s = checkedStore(store, { fetcher });
      const r = await controllerRun(s, request, ['in-browser']);
      expect(r.confirmed).toBe(false);
      expect(r.hit).toBeNull();
      expect(store.lookup).not.toHaveBeenCalled();
    }
  });

  it('does not confirm when version.json does not answer within VERSION_CHECK_MS', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      }));
      const store = fakeStore();
      const s = checkedStore(store, { fetcher });
      const off = s.off();
      await vi.advanceTimersByTimeAsync(VERSION_CHECK_MS - 1);
      let done = false;
      off.then(() => { done = true; });
      await Promise.resolve();
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await off;
      expect(s.confirmed('in-browser')).toBe(false);
      expect(await s.lookup(request, ['in-browser'])).toBeNull();
      expect(store.lookup).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('checks again on the next Run, so a pdlang update while the page is open is seen', async () => {
    const store = fakeStore();
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: BUILD }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: 'ffffffffffff0000' }) });
    const s = checkedStore(store, { fetcher });
    expect((await controllerRun(s, request, ['in-browser'])).confirmed).toBe(true);
    const second = await controllerRun(s, request, ['in-browser']);
    expect(second.confirmed).toBe(false);
    expect(second.hit).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('asks nothing once the engine itself confirmed its version, or when nothing in-browser is stored', async () => {
    const fetcher = served(BUILD);
    const engine = fakeStore(MARKER, ['in-browser']);
    const s = checkedStore(engine, { fetcher });
    const r = await controllerRun(s, request, ['in-browser']);
    expect(r.confirmed).toBe(true);
    expect(engine.lookup).toHaveBeenCalledWith(request, ['in-browser']);
    const empty = fakeStore(null);
    const e = checkedStore(empty, { fetcher });
    await controllerRun(e, request, ['in-browser']);
    expect(empty.lookup).toHaveBeenCalledWith(request, ['in-browser']);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('a failed check followed by the engine confirming (the controller waited for pdlang) looks the module up', async () => {
    const engine = [];
    const store = fakeStore(MARKER, engine);
    const s = checkedStore(store, { fetcher: served(BUILD, 404) });
    await s.off();
    expect(s.confirmed('in-browser')).toBe(false);
    engine.push('in-browser'); // noteVersion with the same version
    expect(s.confirmed('in-browser')).toBe(true);
    await s.lookup(request, ['in-browser']);
    expect(store.lookup).toHaveBeenCalledWith(request, ['in-browser']);
  });

  it('no longer confirms a marker that changed after the check', async () => {
    let marker = MARKER;
    const store = fakeStore();
    store.version = vi.fn((kind) => (kind === 'in-browser' ? marker : undefined));
    const s = checkedStore(store, { fetcher: served(BUILD) });
    await s.off();
    expect(s.confirmed('in-browser')).toBe(true);
    marker = 'pdlang version 0.0.1 (ffffffffffff)';
    expect(s.confirmed('in-browser')).toBe(false);
    expect(await s.lookup(request, ['in-browser'])).toBeNull();
  });
});
