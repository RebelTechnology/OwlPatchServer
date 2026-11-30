import { describe, it, expect, vi } from 'vitest';
import { PdEditorSession } from './session';

const enc = (s) => new TextEncoder().encode(s);
const MAIN = '#N canvas 0 50 450 300 12;\r\n#X obj 30 30 osc~ 440;\r\n#X obj 30 60 voice;\r\n';
const VOICE = '#N canvas 0 50 450 300 12;\n#X obj 30 30 inlet;\n';

const setOf = (writable = true) => ({
  id: 'p1',
  name: 'p',
  main: 'main.pd',
  kind: 'pd',
  writable,
  files: [
    { name: 'main.pd', bytes: enc(MAIN), version: '"v1"' },
    { name: 'voice.pd', bytes: enc(VOICE), version: '"v2"' },
  ],
});

describe('PdEditorSession', () => {
  it('resolves abstractions from the set and saves nothing when unedited', async () => {
    const s = new PdEditorSession(setOf());
    expect(s.store.resolve('voice.pd')).toBeDefined();
    expect(s.store.resolve('other.pd')).toBeUndefined();
    expect(s.isDirty()).toBe(false);
    const storage = { save: vi.fn() };
    expect(await s.save(storage)).toEqual({ status: 'nothing', conflicts: [] });
    expect(storage.save).not.toHaveBeenCalled();
    expect(s.currentFiles().map((f) => f.name)).toEqual(['main.pd', 'voice.pd']);
  });

  it('saves an edit with the ETag it was opened with, and keeps the next version', async () => {
    const s = new PdEditorSession(setOf());
    expect(s.store.placeObject(10, 10, 'print').ok).toBe(true);
    expect(s.isDirty()).toBe(true);
    const storage = { save: vi.fn(async () => ({ status: 'saved', saved: { 'main.pd': '"v3"' } })) };
    expect(await s.save(storage)).toEqual({ status: 'saved', conflicts: [] });
    const [id, changes] = storage.save.mock.calls[0];
    expect(id).toBe('p1');
    expect(changes).toHaveLength(1);
    expect(changes[0].name).toBe('main.pd');
    expect(changes[0].baseVersion).toBe('"v1"');
    expect(new TextDecoder().decode(changes[0].bytes)).toContain('print');
    expect(s.isDirty()).toBe(false);

    s.store.placeObject(20, 20, 'print');
    await s.save(storage);
    expect(storage.save.mock.calls[1][1][0].baseVersion).toBe('"v3"');
  });

  it('reports a conflict and stays dirty', async () => {
    const s = new PdEditorSession(setOf());
    s.store.placeObject(10, 10, 'print');
    const storage = {
      save: async () => ({ status: 'conflict', saved: {}, conflicts: [{ name: 'main.pd', currentVersion: '"v9"' }] }),
    };
    const r = await s.save(storage);
    expect(r.status).toBe('conflict');
    expect(r.conflicts[0].name).toBe('main.pd');
    expect(s.isDirty()).toBe(true);
  });

  it('undoing an edit makes the set clean again', () => {
    const s = new PdEditorSession(setOf());
    s.store.placeObject(10, 10, 'print');
    expect(s.isDirty()).toBe(true);
    s.store.undo();
    expect(s.isDirty()).toBe(false);
  });

  it('is read only for a user who may not save', async () => {
    const s = new PdEditorSession(setOf(false));
    expect(s.store.getSnapshot().mode).toBe('run');
    s.store.setMode('edit');
    expect(s.store.getSnapshot().mode).toBe('run');
    const storage = { save: vi.fn() };
    expect(await s.save(storage)).toEqual({ status: 'nothing', conflicts: [] });
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('builds a pdlang compile request from the current bytes', () => {
    const s = new PdEditorSession(setOf());
    s.store.placeObject(10, 10, 'print');
    const req = s.compileRequest();
    expect(req.mode).toBe('pdlang');
    expect(req.main).toBe('main.pd');
    expect(req.files.map((f) => f.name)).toEqual(['main.pd', 'voice.pd']);
    expect(new TextDecoder().decode(req.files[0].bytes)).toContain('print');
  });
});
