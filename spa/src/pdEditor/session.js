import { EditorStore } from '@pd-editor/editor-core';
import { boxClass, boxText, boxes, parsePatchBytes, serializePatchBytes } from '@pd-editor/model';

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// One open patch set: an EditorStore on the main file, abstractions resolved from the set's other files
// (names are flat on OwlPatchServer), and the bytes and ETag of every file. A file is serialised only
// after its patch object changed, so an unedited file keeps its stored bytes (G2) and an unedited set
// saves nothing. No React.
export class PdEditorSession {
  constructor(set, { onChange } = {}) {
    this.id = set.id;
    this.name = set.name;
    this.main = set.main;
    this.writable = !!set.writable;
    this.files = new Map(set.files.map((f) => [f.name, { bytes: f.bytes, version: f.version }]));
    this.dirty = new Map(); // name -> bytes not saved yet
    this.parsed = new Map(); // name -> Patch, for resolve
    this.last = new Map(); // document name -> the patch object last looked at
    this.listeners = new Set();
    this.onChange = onChange;

    const main = this.files.get(this.main);
    this.store = EditorStore.fromBytes(main ? main.bytes : new Uint8Array(), {
      name: this.main,
      resolve: (file) => this.resolve(file),
    });
    for (const d of this.store.documents()) {
      this.last.set(d.name, d.patch);
    }
    this.unsubscribe = this.store.subscribe(() => this.changed());
    if (!this.writable) {
      // The editor has no read-only prop: keep it in run mode, which refuses edits.
      this.store.setMode('run');
    }
  }

  resolve(file) {
    if (!this.files.has(file)) {
      return undefined;
    }
    let patch = this.parsed.get(file);
    if (!patch) {
      patch = EditorStore.fromBytes(this.files.get(file).bytes).getSnapshot().patch;
      this.parsed.set(file, patch);
    }
    return patch;
  }

  changed() {
    if (!this.writable) {
      if (this.store.getSnapshot().mode === 'edit') {
        this.store.setMode('run');
      }
      return;
    }
    let any = false;
    for (const d of this.store.documents()) {
      if (this.last.get(d.name) === d.patch) {
        continue;
      }
      this.last.set(d.name, d.patch);
      const stored = this.files.get(d.name);
      if (!stored) {
        continue;
      }
      // Keep the edited patch: an abstraction closed and opened again shows its unsaved edits.
      this.parsed.set(d.name, d.patch);
      const bytes = serializePatchBytes(d.patch);
      if (sameBytes(bytes, stored.bytes)) {
        this.dirty.delete(d.name);
      } else {
        this.dirty.set(d.name, bytes);
      }
      any = true;
    }
    if (any) {
      for (const fn of this.listeners) fn();
      if (this.onChange) this.onChange();
    }
  }

  // Show a file of the set: the main file is the patch itself, any other file is opened as an
  // abstraction document on top of it (the Source tab's file tabs). Edits stay in the session, so
  // switching files keeps them. Returns false for a file that is not in the set.
  show(name) {
    if (!this.files.has(name)) {
      return false;
    }
    const open = this.store.documents();
    const top = open[open.length - 1];
    if (top && top.name === name) {
      return true;
    }
    while (this.store.documents().length > 1) {
      this.store.closeAbstraction();
    }
    if (name !== this.main) {
      const patch = this.resolve(name);
      if (!patch || !this.store.pushDocument(name, patch).ok) {
        return false;
      }
    }
    return true;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  isDirty() {
    return this.dirty.size > 0;
  }

  // The set's files with their current bytes, the main file first.
  currentFiles() {
    const out = [];
    const bytesOf = (name) => this.dirty.get(name) || this.files.get(name).bytes;
    if (this.files.has(this.main)) out.push({ name: this.main, bytes: bytesOf(this.main) });
    for (const name of this.files.keys()) {
      if (name !== this.main) out.push({ name, bytes: bytesOf(name) });
    }
    return out;
  }

  // The plain compile request (pdlang mode); abstractions sit beside the main file in a flat set.
  compileRequest() {
    return { files: this.currentFiles(), main: this.main, mode: 'pdlang' };
  }

  // The set as the run controller (@pd-editor/run) reads it: the files with their current bytes, the text
  // of a box (for the problems it reports) and the path of an editor document (names are flat here).
  runSource() {
    return {
      main: this.main,
      files: () => this.currentFiles(),
      boxText: (file, canvasPath, index) => {
        const stored = this.files.has(file) ? (this.dirty.get(file) || this.files.get(file).bytes) : null;
        if (!stored) return null;
        let canvas = parsePatchBytes(stored).root;
        for (const k of canvasPath) canvas = canvas ? boxes(canvas)[k]?.canvas ?? null : null;
        const b = canvas ? boxes(canvas)[index] : undefined;
        if (!b) return null;
        return boxText(b.atoms).replace(/\s+/g, ' ').trim() || boxClass(b) || null;
      },
      pathOfDocument: (name) => (this.files.has(name) ? name : undefined),
    };
  }

  // Save every changed file with the version it was opened with (If-Match). Resolves to
  // { status: 'nothing' | 'saved' | 'conflict', conflicts }. Never retries blindly.
  async save(storage) {
    if (!this.writable || this.dirty.size === 0) {
      return { status: 'nothing', conflicts: [] };
    }
    const sent = [...this.dirty].map(([name, bytes]) => ({
      name,
      bytes,
      baseVersion: this.files.get(name).version,
    }));
    const result = await storage.save(this.id, sent);
    for (const [name, version] of Object.entries(result.saved)) {
      const change = sent.find((c) => c.name === name);
      this.files.set(name, { bytes: change.bytes, version });
      if (this.dirty.get(name) === change.bytes) {
        this.dirty.delete(name);
      }
    }
    if (this.onChange) this.onChange();
    for (const fn of this.listeners) fn();
    return result.status === 'conflict'
      ? { status: 'conflict', conflicts: result.conflicts }
      : { status: 'saved', conflicts: [] };
  }

  dispose() {
    this.unsubscribe();
    this.listeners.clear();
  }
}
