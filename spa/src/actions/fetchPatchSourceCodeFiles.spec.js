import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import configureStore from 'redux-mock-store';
import { thunk } from 'redux-thunk';

import fetchPatchSourceCodeFiles from './fetchPatchSourceCodeFiles';

// Regression test for the GitHub source-file fetch error path (docs/bugfixes.md): when the client cannot fetch
// a patch's github.com source (a non-OK response from the GitHub contents API, e.g. offline or not public), the
// thunk must dispatch a handled FETCH_PATCH_SOURCE_FILE_ERROR, not throw `ReferenceError: url is not defined`
// from an error branch that referenced an undefined variable. The functional UI check (test/func-migrated.sh)
// surfaced this when a compiled patch had a github.com source.

const mockStore = configureStore([ thunk ]);

// Lets the thunk's fire-and-forget fetch promises settle before assertions.
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('fetchPatchSourceCodeFiles: GitHub fetch error path', () => {
  let store;
  let originalFetch;

  beforeEach(() => {
    store = mockStore({});
    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  const githubUrl = 'https://github.com/pingdynasty/OwlPatches/blob/blob-src/GainCurve.h';

  it('dispatches a handled error (no ReferenceError) when the GitHub contents API answers >= 400', async () => {
    global.fetch = vi.fn(() => Promise.resolve({ status: 404, statusText: 'Not Found' }));

    // The thunk must not throw synchronously or reject the dispatch.
    expect(() => store.dispatch(fetchPatchSourceCodeFiles([ githubUrl ], 'patch-1'))).to.not.throw();
    await flush();

    const types = store.getActions().map(a => a.type);
    expect(types).to.include('FETCH_PATCH_SOURCE_FILE_REQUEST');
    expect(types).to.include('FETCH_PATCH_SOURCE_FILE_ERROR');

    const err = store.getActions().find(a => a.type === 'FETCH_PATCH_SOURCE_FILE_ERROR');
    expect(err.patchId).to.equal('patch-1');
    expect(err.index).to.equal(0);
    // The reason is the app's own message, not a thrown ReferenceError leaking through.
    expect(err.reason).to.be.a('string');
  });

  it('decodes and succeeds when the GitHub contents API returns base64 content', async () => {
    const content = Buffer.from('// hello\n', 'utf8').toString('base64');
    global.fetch = vi.fn(() => Promise.resolve({ status: 200, json: () => Promise.resolve({ content, encoding: 'base64' }) }));

    store.dispatch(fetchPatchSourceCodeFiles([ githubUrl ], 'patch-2'));
    await flush();

    const success = store.getActions().find(a => a.type === 'FETCH_PATCH_SOURCE_FILE_SUCCESS');
    expect(success).to.exist;
    expect(success.fileString).to.contain('hello');
  });
});
