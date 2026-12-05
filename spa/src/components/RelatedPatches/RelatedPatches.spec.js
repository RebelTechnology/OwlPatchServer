import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RelatedPatches } from 'components';

afterEach(cleanup);

const show = load => render(<MemoryRouter><RelatedPatches patchId="abc" load={load} /></MemoryRouter>);

describe('RelatedPatches', () => {

  it('shows a More like this row with a link, the author and the shared tags of each patch', async () => {
    const load = vi.fn(() => Promise.resolve([
      { _id: '1', name: 'Delay Two', seoName: 'Delay_Two', author: { wordpressId: 7, name: 'Alice' }, sharedTags: [ 'delay', 'lofi' ] },
      { _id: '2', name: 'Other', seoName: 'Other', sharedTags: [] },
    ]));
    const { container } = show(load);
    await waitFor(() => expect(container.querySelectorAll('.related-patch').length).to.equal(2));
    expect(load).toHaveBeenCalledWith('abc');
    expect(container.querySelector('h3').textContent).to.equal('More like this');
    const first = container.querySelector('.related-patch');
    expect(first.querySelector('a').getAttribute('href')).to.equal('/patch/Delay_Two');
    expect(first.querySelector('.related-patch-author').textContent).to.equal('Alice');
    expect(first.querySelector('.related-patch-tags').textContent).to.equal('delay, lofi');
  });

  it('shows nothing when there are none, or when the request fails', async () => {
    const empty = show(() => Promise.resolve([]));
    await Promise.resolve();
    expect(empty.container.querySelector('#related-patches')).to.equal(null);
    expect(empty.container.querySelector('h3')).to.equal(null);
    expect(empty.container.textContent).to.not.contain('More like this');
    expect(empty.container.innerHTML).to.equal('');
    cleanup();
    const failing = show(() => Promise.reject(new Error('x')));
    await Promise.resolve();
    expect(failing.container.querySelector('#related-patches')).to.equal(null);
  });
});
