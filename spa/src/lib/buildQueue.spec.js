import { describe, it, expect, vi } from 'vitest';
import { waitForBuild } from './buildQueue';

const reply = (status, json, headers = {}) => ({
  status,
  headers: { get: name => headers[name] },
  body: null,
  json: () => Promise.resolve(json || {})
});
const sequence = replies => vi.fn(() => Promise.resolve(replies.shift()));

describe('waitForBuild', () => {
  it('resolves at once when the build exists', async () => {
    const request = sequence([reply(200)]);
    await waitForBuild('p1', 'OWL3', { request });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toContain('platform=OWL3');
  });

  it('polls the status after a 202, waiting Retry-After, until ready', async () => {
    const request = sequence([
      reply(202, { build: { state: 'queued' } }, { 'Retry-After': '7' }),
      reply(200, { state: 'compiling' }),
      reply(200, { state: 'ready' })
    ]);
    const sleep = vi.fn(() => Promise.resolve());
    const states = [];
    await waitForBuild('p1', 'OWL3', { request, sleep, onState: j => states.push(j.state) });
    expect(sleep.mock.calls.map(c => c[0])).toEqual([7000, 7000]);
    expect(request.mock.calls[1][0]).toBe('/builds/p1/status?platform=OWL3');
    expect(states).toEqual(['queued', 'compiling']);
  });

  it('rejects with the failure of a failed job', async () => {
    const request = sequence([reply(202, { build: { state: 'queued' } }), reply(200, { state: 'failed', message: 'error: nope' })]);
    await expect(waitForBuild('p1', 'OWL3', { request, sleep: () => Promise.resolve() })).rejects.toMatchObject({ code: 'failed', message: 'error: nope' });
  });

  it('asks again when the job is gone, and reports a failed build', async () => {
    const request = sequence([
      reply(202, { build: { state: 'queued' } }),
      reply(200, { state: 'none' }),
      reply(404, { message: 'The OWL3 build failed.', build: { state: 'failed' } })
    ]);
    await expect(waitForBuild('p1', 'OWL3', { request, sleep: () => Promise.resolve() })).rejects.toMatchObject({ code: 'failed', message: 'The OWL3 build failed.' });
  });

  it('reports a build that cannot be queued as unavailable', async () => {
    const request = sequence([reply(404, { message: 'Build file not available.' })]);
    await expect(waitForBuild('p1', 'OWL3', { request })).rejects.toMatchObject({ code: 'unavailable' });
  });
});
