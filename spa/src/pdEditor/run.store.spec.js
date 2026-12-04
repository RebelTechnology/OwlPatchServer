import { describe, it, expect, vi } from 'vitest';
import { ModuleStore, RunController } from '@pd-editor/run';
import { checkedStore } from './run';

// checkedStore with the vendored run package's real RunController and ModuleStore (run 0.1.1, B64): a stored
// in-browser module plays without starting pdlang when /pdlang/version.json names the build that made it, and
// the controller still waits for pdlang when it does not. The compiler, the player and the store's backend are
// fakes; nothing loads pdlang or audio.

const enc = new TextEncoder();
const OSC = '#N canvas 0 50 450 300 12;\n#X obj 10 10 osc~ 440;\n#X obj 10 50 dac~;\n#X connect 0 0 1 0;\n';
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const BUILD = '19c04b2ac4d2aaaabbbbccccddddeeeeffff0000';
const SAME = 'pdlang version 0.0.1 (19c04b2ac4d2)';
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

function memoryBackend() {
  const entries = new Map();
  const bodies = new Map();
  const vers = {};
  return {
    entries,
    list: async () => [...entries.values()],
    read: async (key) => ({ meta: entries.get(key), body: bodies.get(key) }),
    write: async (meta, body) => {
      entries.set(meta.key, meta);
      bodies.set(meta.key, body);
    },
    touch: async (key, lastUsed) => {
      const m = entries.get(key);
      if (m) entries.set(key, { ...m, lastUsed });
    },
    remove: async (keys) => {
      for (const k of keys) {
        entries.delete(k);
        bodies.delete(k);
      }
    },
    versions: async () => ({ ...vers }),
    setVersion: async (kind, version) => {
      vers[kind] = version;
    },
  };
}

// The in-browser engine: info() answers only after up() (pdlang starting); `asked` counts the starts.
function pdlang(version) {
  let open;
  const gate = new Promise((r) => { open = r; });
  const c = {
    asked: 0,
    up: () => open(),
    requests: [],
    async info() {
      c.asked++;
      await gate;
      return { kind: 'in-browser', compilerVersion: version, modes: ['pdlang'] };
    },
    async compile(request) {
      c.requests.push(request);
      return { ok: true, wasm: WASM, diagnostics: [] };
    },
  };
  return c;
}

function run(store, compiler) {
  const lines = [];
  const loads = [];
  const source = {
    main: 'main.pd',
    files: () => [{ name: 'main.pd', bytes: enc.encode(OSC) }],
    flush: async () => {},
    boxText: () => null,
    pathOfDocument: (d) => d,
  };
  const player = {
    play: async (wasm) => {
      loads.push(wasm);
      return { receivers: [], boxes: [] };
    },
    sendMessage: async () => true,
    guiInput: async () => true,
    boxClick: async () => true,
    readDisplay: () => {},
    setDsp: async () => {},
    get running() { return loads.length > 0; },
    dispose: () => {},
  };
  const controller = new RunController({
    source,
    compiler,
    chooser: { getState: () => ({ choice: 'in-browser', ready: false, lastUsed: 'in-browser' }), subscribe: () => () => {} },
    createPlayer: async () => player,
    moduleStore: store,
    say: (level, text) => lines.push(text),
    print: () => {},
  });
  return { controller, lines, loads };
}

// A visit that compiled OSC with pdlang `version` and stored it; returns a store reopened over the same
// backend (the next page load).
async function storedBy(version) {
  const backend = memoryBackend();
  const engine = pdlang(version);
  engine.up();
  const first = run(new ModuleStore({ backend }), engine);
  await first.controller.run();
  for (let i = 0; i < 40 && backend.entries.size === 0; i++) await tick();
  expect(backend.entries.size).toBe(1);
  return () => new ModuleStore({ backend });
}

const versionJson = (version) => vi.fn(async () => ({ ok: true, json: async () => ({ version }) }));

describe('checkedStore with the real RunController and ModuleStore', () => {
  it('a store hit plays without starting pdlang when version.json names the stored build', async () => {
    const reopened = await storedBy(SAME);
    const engine = pdlang(SAME); // never comes up
    const fetcher = versionJson(BUILD);
    const t = run(checkedStore(reopened(), { fetcher }), engine);
    await t.controller.run();
    expect(t.controller.getSnapshot().state).toBe('running');
    expect(t.loads).toHaveLength(1);
    expect(engine.asked).toBe(0);
    expect(engine.requests).toHaveLength(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(t.lines.some((l) => /from the module store/.test(l))).toBe(true);
    expect(t.lines.some((l) => /Waiting for pdlang/.test(l))).toBe(false);
  });

  it('another build in version.json: the controller waits for pdlang, which compiles', async () => {
    const reopened = await storedBy(SAME);
    const engine = pdlang('pdlang version 0.0.1 (ffffffffffff)');
    const t = run(checkedStore(reopened(), { fetcher: versionJson('ffffffffffff0000') }), engine);
    const going = t.controller.run();
    await settle();
    expect(t.loads).toHaveLength(0); // the old module was not played
    expect(t.lines.some((l) => /Waiting for pdlang's version/.test(l))).toBe(true);
    engine.up();
    await going;
    expect(engine.requests).toHaveLength(1);
    expect(t.lines.some((l) => /from the module store/.test(l))).toBe(false);
  });

  it('no answer from version.json: the controller waits for pdlang, and its same version lets the hit play', async () => {
    const reopened = await storedBy(SAME);
    const engine = pdlang(SAME);
    const t = run(checkedStore(reopened(), { fetcher: vi.fn(async () => { throw new Error('offline'); }) }), engine);
    const going = t.controller.run();
    await settle();
    expect(t.loads).toHaveLength(0);
    engine.up();
    await going;
    expect(engine.requests).toHaveLength(0);
    expect(t.lines.some((l) => /from the module store/.test(l))).toBe(true);
  });
});
