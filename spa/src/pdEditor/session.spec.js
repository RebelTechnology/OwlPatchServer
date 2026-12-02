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

  it('shows a file of the set: the main file, or an abstraction on top of it', () => {
    const s = new PdEditorSession(setOf());
    const names = () => s.store.getSnapshot().documents;
    expect(names()).toEqual(['main.pd']);
    expect(s.show('voice.pd')).toBe(true);
    expect(names()).toEqual(['main.pd', 'voice.pd']);
    expect(s.show('voice.pd')).toBe(true);
    expect(names()).toEqual(['main.pd', 'voice.pd']);
    expect(s.show('main.pd')).toBe(true);
    expect(names()).toEqual(['main.pd']);
    expect(s.show('other.pd')).toBe(false);
    expect(names()).toEqual(['main.pd']);
  });

  it('keeps an abstraction\'s unsaved edit when another file is shown and it is shown again', async () => {
    const s = new PdEditorSession(setOf());
    s.show('voice.pd');
    expect(s.store.placeObject(10, 10, 'outlet').ok).toBe(true);
    expect(s.isDirty()).toBe(true);
    s.show('main.pd');
    expect(s.isDirty()).toBe(true);
    s.show('voice.pd');
    expect(s.isDirty()).toBe(true);
    expect(s.store.serialize()).toContain('outlet');
    const storage = { save: vi.fn(async () => ({ status: 'saved', saved: { 'voice.pd': '"v5"' } })) };
    expect((await s.save(storage)).status).toBe('saved');
    const changes = storage.save.mock.calls[0][1];
    expect(changes.map((c) => c.name)).toEqual(['voice.pd']);
    expect(changes[0].baseVersion).toBe('"v2"');
    expect(new TextDecoder().decode(changes[0].bytes)).toContain('outlet');
  });

  it('is the run controller\'s source: current bytes, box text, document paths', () => {
    const s = new PdEditorSession(setOf());
    const src = s.runSource();
    expect(src.main).toBe('main.pd');
    expect(src.files().map((f) => f.name)).toEqual(['main.pd', 'voice.pd']);
    expect(src.boxText('main.pd', [], 0)).toBe('osc~ 440');
    expect(src.boxText('main.pd', [], 9)).toBeNull();
    expect(src.boxText('none.pd', [], 0)).toBeNull();
    expect(src.pathOfDocument('voice.pd')).toBe('voice.pd');
    expect(src.pathOfDocument('none.pd')).toBeUndefined();
    // an unsaved edit is what Run compiles and what its messages read
    s.store.placeObject(10, 10, 'print edited');
    expect(src.files().find((f) => f.name === 'main.pd').bytes).toEqual(s.currentFiles()[0].bytes);
    expect(src.boxText('main.pd', [], 2)).toBe('print edited');
  });
});
