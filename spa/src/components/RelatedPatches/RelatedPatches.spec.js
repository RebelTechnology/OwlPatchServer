import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RelatedPatches } from 'components';
import { TILE_BACKGROUND, TILE_COLOUR } from '../../lib/tileColours';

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

  it('links each author to the author page (issue110)', async () => {
    const { container } = show(() => Promise.resolve([ { _id: '1', name: 'D', seoName: 'D', author: { name: 'Alice B' }, sharedTags: [] } ]));
    await waitFor(() => expect(container.querySelector('.related-patch-author a')).to.exist);
    expect(container.querySelector('.related-patch-author a').getAttribute('href')).to.equal('/patches/authors/Alice%20B');
  });

  it('uses the same background and text colours as the Instructions box (issue108)', async () => {
    const { container } = show(() => Promise.resolve([ { _id: '1', name: 'D', seoName: 'D', author: { name: 'A' }, sharedTags: [] } ]));
    await waitFor(() => expect(container.querySelector('.related-patch')).to.exist);
    const li = container.querySelector('.related-patch');
    const probe = document.createElement('div');
    probe.style.background = TILE_BACKGROUND;
    probe.style.color = TILE_COLOUR;
    expect(li.style.background).to.equal(probe.style.background);
    expect(li.style.color).to.equal(probe.style.color);
    expect(container.querySelector('.related-patch-link').style.color).to.equal(probe.style.color);
  });
});
