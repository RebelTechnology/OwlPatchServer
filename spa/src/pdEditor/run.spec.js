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
  createBrowserModuleStore: vi.fn(() => null),
}));

import { createRun, createPageModules, checkedStore, sameBuild, PDLANG_INDEX_URL } from './run';

const BUILD = '1234567890abcdef1234567890abcdef12345678';
const MARKER = 'pdlang version 0.0.1 (1234567890ab)';

// A ModuleStore's surface, with the in-browser version `marker` (null: none).
function fakeStore(marker = MARKER) {
  return {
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
    expect(s.confirmed('in-browser')).toBe(false); // run 0.1.0's store has no confirmed()
    store.confirmed = vi.fn(() => true);
    expect(s.confirmed('in-browser')).toBe(true);
  });
});
