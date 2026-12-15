// webAudio.js with a fake AudioWorklet: the fake AudioWorkletNode instantiates the real processor
// (public/audio-worklet/patch-processor.js) in this process and joins its port to the page's, so a
// patch (the synthetic web build from test/fixtures) runs through the same messages as in a browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import owl from './webAudio';

const here = path.dirname(fileURLToPath(import.meta.url));
const spaDir = path.join(here, '../..');
const processorSource = fs.readFileSync(path.join(spaDir, 'public/audio-worklet/patch-processor.js'), 'utf8');
const patchSource = fs.readFileSync(path.join(spaDir, '../test/fixtures/synthetic/builds/synthetic-gain.js'), 'utf8');

const SAMPLE_RATE = 48000;

const fakeAudio = () => {
  const registry = {};
  const nodes = [];
  const gains = [];
  const connect = () => ({ connect: vi.fn(), disconnect: vi.fn() });

  // The worklet side: AudioWorkletGlobalScope's AudioWorkletProcessor and registerProcessor.
  class AudioWorkletProcessor {
    constructor() {
      this.port = { onmessage: null, postMessage: msg => this.toPage(msg) };
    }
  }
  // eslint-disable-next-line no-new-func
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', processorSource)(
    AudioWorkletProcessor, (name, cls) => { registry[name] = cls; }, SAMPLE_RATE);

  class AudioWorkletNode {
    constructor(ctx, name, options) {
      this.options = options;
      this.processor = new registry[name]({ processorOptions: options.processorOptions });
      this.connections = [];
      this.processor.toPage = msg => { this.port.onmessage && this.port.onmessage({ data: msg }); };
      this.port = {
        onmessage: null,
        postMessage: msg => this.processor.port.onmessage({ data: msg }),
      };
      nodes.push(this);
    }
    connect(target) { this.connections.push(target); }
    disconnect() { this.connections = []; }
    // One render quantum, as the browser's audio thread would call it.
    render(input) {
      const out = [new Float32Array(128), new Float32Array(128)];
      this.processor.process([input || []], [out]);
      return out;
    }
  }

  class AudioContext {
    constructor() {
      this.sampleRate = SAMPLE_RATE;
      this.currentTime = 0;
      this.destination = { name: 'destination' };
      this.addModule = vi.fn(() => Promise.resolve());
      this.audioWorklet = { addModule: this.addModule };
    }
    createGain() { const g = { ...connect(), gain: { value: 1 } }; gains.push(g); return g; }
    createChannelSplitter() { return connect(); }
    createMediaStreamSource() { return connect(); }
    createMediaElementSource(el) { this.sources = (this.sources || []).concat([el]); return connect(); }
  }
  return { AudioContext, AudioWorkletNode, nodes, gains };
};

let audio;
beforeEach(() => {
  audio = fakeAudio();
  window.AudioContext = audio.AudioContext;
  window.AudioWorkletNode = audio.AudioWorkletNode;
  globalThis.AudioWorkletNode = audio.AudioWorkletNode;
  owl.audioContext = null;
  owl.setPatchSource(patchSource);
});
afterEach(() => {
  delete window.AudioContext;
  delete window.AudioWorkletNode;
  delete globalThis.AudioWorkletNode;
  delete globalThis.__owlPatchAudio;
});

const start = async () => {
  const instance = owl.initPatchAudio();
  await instance.ready;
  return { instance, node: audio.nodes[0] };
};

describe('webAudio (AudioWorklet)', () => {
  it('needs AudioWorkletNode', () => {
    expect(owl.webAudioApiIsAvailable()).toBe(true);
    delete window.AudioWorkletNode;
    expect(owl.webAudioApiIsAvailable()).toBe(false);
  });

  it('loads the worklet module served with the build and runs the patch in it', async () => {
    const { instance, node } = await start();
    expect(owl.audioContext.addModule).toHaveBeenCalledWith(expect.stringMatching(/audio-worklet\/patch-processor\.js$/));
    expect(node.options.outputChannelCount).toEqual([2]);
    expect(instance.getPatchName()).toBe('Synthetic Gain');
    expect(instance.getParameterName(1)).toBe('Tone');
    expect(instance.getParameter(0)).toBe(0.5);
    const out = node.render();
    expect(out[0].some(v => Math.abs(v) > 0.01)).toBe(true);
    expect(instance.getNumInputs()).toBe(2);
  });

  it('takes a file input from the audio element the page has now, not the one it had before', async () => {
    const { instance } = await start();
    const first = {};
    const second = {};
    instance.useFileInput(first);
    instance.useFileInput(first);
    expect(owl.audioContext.sources).toEqual([first]);
    instance.useFileInput(second);
    expect(owl.audioContext.sources).toEqual([first, second]);
  });

  it('fails ready without a patch source', async () => {
    owl.setPatchSource(null);
    await expect(owl.initPatchAudio().ready).rejects.toThrow(/no patch source/);
  });

  it('passes parameters to the patch', async () => {
    const { instance, node } = await start();
    const peak = () => Math.max(...node.render()[0].map(Math.abs));
    expect(peak()).toBeGreaterThan(0.05);
    instance.update(0, 0);
    expect(peak()).toBeLessThan(1e-6);
    instance.update(0, 1);
    expect(peak()).toBeGreaterThan(0.1);
    expect(instance.getParameter(0)).toBe(1);
  });

  it('queues messages sent before the worklet is ready', async () => {
    const instance = owl.initPatchAudio();
    instance.update(0, 0);
    await instance.ready;
    const out = audio.nodes[0].render();
    expect(Math.max(...out[0].map(Math.abs))).toBeLessThan(1e-6);
  });

  it('passes button presses and reports the LED colour from the patch', async () => {
    const { instance, node } = await start();
    instance.update(80, 1); // pushbutton and button A
    expect(instance.getButtons() & (1 << 1)).toBeTruthy();
    node.processor.postState();
    expect(instance.getButtons() & (1 << 4)).toBeTruthy();
    instance.update(81, 1); // button B
    node.processor.postState();
    expect(instance.getButtons() & (1 << 5)).toBeTruthy();
    instance.update(80, 0);
    node.processor.postState();
    expect(instance.getButtons() & (1 << 4)).toBeFalsy();
    expect(instance.getPushButtonLedColour()).toBe(null);
  });

  it('passes MIDI to the patch', async () => {
    const { instance, node } = await start();
    const spy = vi.spyOn(node.processor.fn, 'processMidi');
    instance.processMidi(0x90, 60, 100);
    expect(spy).toHaveBeenCalledWith(0, 0x90, 60, 100);
  });

  it('feeds audio input into the patch, from a node or the keyboard tone target', async () => {
    const { instance, node } = await start();
    instance.update(0, 0); // the patch adds its own tone: mute it, leaving the input
    const input = [new Float32Array(128).fill(0.25), new Float32Array(128).fill(-0.5)];
    const out = node.render(input);
    expect(out[0][10]).toBeCloseTo(0.25);
    expect(out[1][10]).toBeCloseTo(-0.5);
    // the input node connects to the stable input target, which feeds the worklet
    const src = { connect: vi.fn(), disconnect: vi.fn() };
    instance.connectInput(src);
    expect(src.connect).toHaveBeenCalledWith(instance.inputTarget);
    expect(instance.inputTarget.connect).toHaveBeenCalledWith(node);
    instance.clearInput();
    expect(src.disconnect).toHaveBeenCalledWith(instance.inputTarget);
    expect(instance.audioContext).toBe(owl.audioContext);
  });

  it('silent input when nothing is connected', async () => {
    const { instance, node } = await start();
    instance.update(0, 0);
    expect(Math.max(...node.render([]).map(c => Math.max(...c.map(Math.abs))))).toBe(0);
  });

  it('connects to the output, mono through a splitter', async () => {
    const { instance } = await start();
    instance.connectToOutput({ outputs: 2 });
    expect(instance.outputNode.connect).toHaveBeenCalledWith(owl.audioContext.destination);
    instance.disconnectFromOutput();
    expect(instance.outputNode.disconnect).toHaveBeenCalled();
    instance.connectToOutput({ outputs: 1 });
    expect(instance.outputNode).not.toBe(audio.gains[1]);
  });

  it('posts meter levels and scope blocks only while subscribed', async () => {
    const { instance, node } = await start();
    const meters = [];
    const scopes = [];
    const post = vi.spyOn(node.processor.port, 'postMessage');
    for (let i = 0; i < 20; i++) node.render();
    expect(post.mock.calls.filter(c => c[0].type === 'meter').length).toBe(0);

    const offMeter = instance.onMeter(m => meters.push(m));
    const offScope = instance.onScope(s => scopes.push(s));
    for (let i = 0; i < 32; i++) node.render();
    expect(meters.length).toBeGreaterThanOrEqual(2);
    expect(meters[0].peak.out[0]).toBeGreaterThan(0.05);
    expect(meters[0].rms.out[0]).toBeGreaterThan(0.01);
    expect(meters[0].peak.in).toEqual([0, 0]);
    expect(scopes).toHaveLength(2); // 32 quanta of 128 frames, one block per 2048
    expect(scopes[0].samples).toHaveLength(2);
    expect(scopes[0].samples[0]).toHaveLength(2048);
    expect(scopes[0].samples[0].some(v => Math.abs(v) > 0.01)).toBe(true);
    expect(scopes[0].sampleRate).toBe(SAMPLE_RATE);

    offMeter();
    offScope();
    const before = meters.length;
    for (let i = 0; i < 16; i++) node.render();
    expect(meters.length).toBe(before);
  });

  it('does the work for the one display shown: levels only, then scope blocks only, then nothing', async () => {
    const { instance, node } = await start();
    const types = () => post.mock.calls.map(c => c[0].type).filter(t => t === 'meter' || t === 'scope');
    const post = vi.spyOn(node.processor.port, 'postMessage');

    const offMeter = instance.onMeter(() => {}); // the VU meter shown
    for (let i = 0; i < 32; i++) node.render();
    expect(types().length).toBeGreaterThan(0);
    expect(types().every(t => t === 'meter')).toBe(true); // no scope samples are copied or posted
    offMeter();

    post.mockClear();
    for (let i = 0; i < 32; i++) node.render(); // a hidden display: no measuring at all
    expect(types()).toEqual([]);

    const offScope = instance.onScope(() => {}); // the scope or the frequency graph shown
    for (let i = 0; i < 32; i++) node.render();
    expect(types()).toContain('scope');
    offScope();

    post.mockClear();
    for (let i = 0; i < 32; i++) node.render();
    expect(types()).toEqual([]);
  });

  it('reports processed blocks, peak and finiteness in its state', async () => {
    const { instance, node } = await start();
    for (let i = 0; i < 40; i++) node.render();
    expect(instance.stats.blocks).toBeGreaterThan(10);
    expect(instance.stats.finite).toBe(true);
    expect(instance.stats.peak).toBeGreaterThan(0);
  });
});

describe('webAudio for an A/B compare', () => {
  const second = fs.readFileSync(path.join(spaDir, '../test/fixtures/synthetic/builds/synthetic-delay.js'), 'utf8');

  it('runs a second patch beside the first, without taking over the browser checks hook', async () => {
    const a = owl.initPatchAudio();
    await a.ready;
    const b = owl.initPatchAudio({ source: second, expose: false });
    await b.ready;
    expect(a.getPatchName()).toBe('Synthetic Gain');
    expect(b.getPatchName()).toBe('Synthetic Pd Delay');
    expect(globalThis.__owlPatchAudio).toBe(a);
  });

  it('gives the input and the MIDI of one patch to its mirror', async () => {
    const a = owl.initPatchAudio();
    await a.ready;
    const b = owl.initPatchAudio({ source: second, expose: false });
    await b.ready;
    const bMidi = vi.spyOn(b, 'processMidi');
    const gainA = audio.gains[0];
    const remove = a.addMirror(b);
    expect(gainA.connect).toHaveBeenCalledWith(b.inputTarget);
    a.processMidi(0x90, 60, 100);
    expect(bMidi).toHaveBeenCalledWith(0x90, 60, 100);
    remove();
    expect(gainA.disconnect).toHaveBeenCalledWith(b.inputTarget);
    a.processMidi(0x80, 60, 0);
    expect(bMidi).toHaveBeenCalledTimes(1);
  });

  it('connects its output to a given node instead of the speakers', async () => {
    const a = owl.initPatchAudio();
    await a.ready;
    const target = { connect: vi.fn() };
    a.connectToOutput({ outputs: 2, destination: target });
    expect(audio.gains[1].connect).toHaveBeenCalledWith(target);
    a.disconnectFromOutput();
    a.connectToOutput({ outputs: 2 });
    expect(audio.gains[1].connect).toHaveBeenLastCalledWith(owl.audioContext.destination);
  });
});

describe('no ScriptProcessorNode', () => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });

  it('is left anywhere in spa/src', () => {
    const offenders = walk(path.join(spaDir, 'src'))
      .filter(f => !f.endsWith('webAudio.spec.js'))
      .filter(f => /createScriptProcessor|ScriptProcessorNode|onaudioprocess/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    expect(/createScriptProcessor|ScriptProcessorNode|onaudioprocess/.test(processorSource)).toBe(false);
  });
});
