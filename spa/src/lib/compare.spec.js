import { describe, it, expect, vi } from 'vitest';
import {
  initialCompare, pickCompare, waitCompare, pauseCompare, compareLoaded, compareFailed, selectSide, toggleSide, leaveCompare, isActive,
  sideGains, crossfadeTo, connectCompare, loadComparePatch, matchPatches, FADE_SECONDS
} from './compare';

const other = { _id: 'b1', seoName: 'Other', name: 'Other' };

describe('compare state machine', () => {
  it('goes off, loading, active, off', () => {
    let s = initialCompare();
    expect(s.status).toBe('off');
    s = pickCompare(s, other, 'b');
    expect(s).toMatchObject({ status: 'loading', side: 'B', other: { seoName: 'Other' } });
    s = compareLoaded(s, 'Other', { parameters: [1] });
    expect(isActive(s)).toBe(true);
    expect(s.other.parameters).toEqual([1]);
    expect(leaveCompare(s)).toEqual(initialCompare());
  });

  it('switches sides once a second patch is chosen, loaded or not (issue113)', () => {
    expect(selectSide(initialCompare(), 'B').side).toBe('A');
    let s = compareLoaded(pickCompare(initialCompare(), other), 'Other');
    expect(toggleSide(s).side).toBe('B');
    expect(toggleSide(toggleSide(s)).side).toBe('A');
    expect(selectSide(s, 'b').side).toBe('B');
    expect(selectSide(s, 'nonsense').side).toBe('A');
    expect(selectSide(waitCompare(initialCompare(), other), 'B')).toMatchObject({ status: 'waiting', side: 'B' });
    expect(selectSide(pickCompare(initialCompare(), other), 'B')).toMatchObject({ status: 'loading', side: 'B' });
  });

  it('waits for the sound with a patch chosen while it is off, and goes back to waiting when it stops (issue113)', () => {
    let s = waitCompare(initialCompare(), other, 'b');
    expect(s).toMatchObject({ status: 'waiting', side: 'B', other: { seoName: 'Other', name: 'Other' } });
    expect(pauseCompare(s)).toBe(s);
    s = compareLoaded(pickCompare(s, s.other, s.side), 'Other', { parameters: [] });
    expect(s.status).toBe('active');
    expect(pauseCompare(s)).toMatchObject({ status: 'waiting', side: 'B', other: { seoName: 'Other' } });
    expect(pauseCompare(initialCompare())).toEqual(initialCompare());
  });

  it('a failure goes back to off with the message, and results for another patch are ignored', () => {
    const s = pickCompare(initialCompare(), other);
    expect(compareLoaded(s, 'Else')).toBe(s);
    expect(compareFailed(s, 'Else', 'x')).toBe(s);
    expect(compareFailed(s, 'Other', 'no build')).toEqual({ status: 'off', other: null, side: 'A', message: 'no build' });
    const active = compareLoaded(s, 'Other');
    expect(compareFailed(active, 'Other', 'late')).toBe(active);
  });
});

const fakeNode = (value = 1) => {
  const calls = [];
  const gain = {
    value,
    cancelScheduledValues: t => calls.push(['cancel', t]),
    setValueAtTime: (v, t) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(['ramp', v, t]),
  };
  return { gain, calls, connect: vi.fn(), disconnect: vi.fn() };
};

describe('compare gains', () => {
  it('hears one side', () => {
    expect(sideGains('A')).toEqual({ A: 1, B: 0 });
    expect(sideGains('B')).toEqual({ A: 0, B: 1 });
  });

  it('ramps from the current gain to the target without a jump', () => {
    const gains = { A: fakeNode(1), B: fakeNode(0) };
    crossfadeTo(gains, 'B', 2);
    expect(gains.A.calls).toEqual([['cancel', 2], ['set', 1, 2], ['ramp', 0, 2 + FADE_SECONDS]]);
    expect(gains.B.calls).toEqual([['cancel', 2], ['set', 0, 2], ['ramp', 1, 2 + FADE_SECONDS]]);
    // a second switch part way starts from where the gain is
    gains.A.gain.value = 0.4; gains.B.gain.value = 0.6;
    gains.A.calls.length = 0;
    crossfadeTo(gains, 'A', 2.01);
    expect(gains.A.calls[1]).toEqual(['set', 0.4, 2.01]);
    expect(gains.A.calls[2][1]).toBe(1);
  });
});

const fakeInstance = () => {
  const ctxGains = [];
  const inst = {
    audioContext: { destination: 'dest', currentTime: 5, createGain: () => { const n = fakeNode(); ctxGains.push(n); return n; } },
    connectToOutput: vi.fn(), disconnectFromOutput: vi.fn(), addMirror: vi.fn(() => inst.unmirror), unmirror: vi.fn(),
  };
  inst.ctxGains = ctxGains;
  return inst;
};

describe('connectCompare', () => {
  it('routes both patches through a gain each, mirrors the input and hears the chosen side', () => {
    const a = fakeInstance();
    const b = fakeInstance();
    b.audioContext = a.audioContext;
    const mix = connectCompare(a, b, { outputsA: 2, outputsB: 1, side: 'B' });
    const { A: ga, B: gb } = mix.gains;
    expect([ga.gain.value, gb.gain.value]).toEqual([0, 1]);
    expect(ga.connect).toHaveBeenCalledWith('dest');
    expect(a.connectToOutput).toHaveBeenCalledWith({ outputs: 2, destination: ga });
    expect(b.connectToOutput).toHaveBeenCalledWith({ outputs: 1, destination: gb });
    expect(a.addMirror).toHaveBeenCalledWith(b);
    mix.select('A');
    expect(ga.calls.pop()).toEqual(['ramp', 1, 5 + FADE_SECONDS]);
    mix.dispose();
    expect(a.unmirror).toHaveBeenCalled();
    expect(b.disconnectFromOutput).toHaveBeenCalled();
  });
});

const response = (status, body, text) => ({ status, ok: status < 400, json: () => Promise.resolve(body), text: () => Promise.resolve(text) });

describe('loadComparePatch', () => {
  it('loads the patch and its web build', async () => {
    const request = vi.fn(path => Promise.resolve(path.startsWith('/patch/')
      ? response(200, { result: { _id: 'b1', name: 'Other', jsAvailable: true } })
      : response(200, null, 'build()')));
    const r = await loadComparePatch('Other', request);
    expect(r.source).toBe('build()');
    expect(request.mock.calls[0][0]).toBe('/patch/?seoName=Other');
    expect(request.mock.calls[1][0]).toMatch(/^\/builds\/b1\?format=js&download=0/);
  });

  it('says why it could not', async () => {
    const detail = result => () => Promise.resolve(response(200, { result }));
    await expect(loadComparePatch('X', () => Promise.resolve(response(404, {})))).rejects.toThrow('There is no patch called X');
    await expect(loadComparePatch('X', detail({ _id: 'b', name: 'Nobuild', jsAvailable: false }))).rejects.toThrow('Nobuild has no web build');
    await expect(loadComparePatch('X', () => Promise.reject(new Error('net')))).rejects.toThrow('no connection');
    const request = path => Promise.resolve(path.startsWith('/patch/') ? response(200, { result: { _id: 'b', name: 'P', jsAvailable: true } }) : response(500, {}));
    await expect(loadComparePatch('X', request)).rejects.toThrow('web build of P could not be loaded (HTTP 500)');
  });
});

describe('matchPatches', () => {
  const list = [{ name: 'Alpha Delay', seoName: 'Alpha_Delay' }, { name: 'Beta', seoName: 'Beta' }, { name: 'Hidden', seoName: 'Hidden', published: false }];
  it('matches by name, not the playing patch and not private ones', () => {
    expect(matchPatches(list, 'DELAY', 'x').map(p => p.name)).toEqual(['Alpha Delay']);
    expect(matchPatches(list, '', 'Beta').map(p => p.name)).toEqual(['Alpha Delay']);
    expect(matchPatches(list, 'zzz')).toEqual([]);
    expect(matchPatches(null, 'a')).toEqual([]);
  });
});
