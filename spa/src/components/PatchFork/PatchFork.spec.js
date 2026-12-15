import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PatchFork } from 'components';
import { ForkButton, forkQuestion } from './PatchFork';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = props => render(<MemoryRouter><PatchFork {...props} /></MemoryRouter>);
const patch = { _id: 'abc', seoName: 'Echo', name: 'Echo', forkCount: 0 };

describe('PatchFork', () => {

  it('offers Fork, when asked to, to a signed-in user and not to an anonymous one', () => {
    expect(show({ patch, signedIn: true }).container.querySelector('#fork-button')).to.equal(null);
    cleanup();
    expect(show({ patch, signedIn: true, showButton: true }).container.querySelector('#fork-button')).to.exist;
    cleanup();
    expect(show({ patch, signedIn: false, showButton: true }).container.querySelector('#fork-button')).to.equal(null);
  });

  it('shows the fork count to everyone', () => {
    expect(show({ patch: { ...patch, forkCount: 3 }, signedIn: false }).container.querySelector('#fork-count').textContent).to.equal('3 forks');
    cleanup();
    expect(show({ patch: { ...patch, forkCount: 1 }, signedIn: false }).container.querySelector('#fork-count').textContent).to.equal('1 fork');
  });

  it('links a fork to the original and names its author', () => {
    const forked = { ...patch, forkOf: { _id: 'o', seoName: 'Original_Patch', name: 'Original Patch', author: { wordpressId: 7, name: 'Alice' } } };
    const { container } = show({ patch: forked, signedIn: false });
    expect(container.querySelector('#fork-of a').getAttribute('href')).to.equal('/patch/Original_Patch');
    expect(container.querySelector('#fork-of').textContent).to.equal('Forked from Original Patch by Alice');
    cleanup();
    expect(show({ patch, signedIn: true }).container.querySelector('#fork-of')).to.equal(null);
  });

  it('shows the name of a deleted original as plain text, without a link', () => {
    const forked = { ...patch, forkOf: { _id: 'o', seoName: 'Gone', name: 'Gone Patch', author: null, deleted: true } };
    const { container } = show({ patch: forked, signedIn: false });
    expect(container.querySelector('#fork-of').textContent).to.equal('Forked from Gone Patch');
    expect(container.querySelector('#fork-of a')).to.equal(null);
  });

  it('asks first, then forks on click', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fork = vi.fn((p, navigate) => Promise.resolve(navigate('/patch/Echo_fork_')));
    const navigate = vi.fn();
    const { container } = show({ patch, signedIn: true, showButton: true, fork, navigate });
    fireEvent.click(container.querySelector('#fork-button'));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/patch/Echo_fork_'));
    expect(fork.mock.calls[0][0]).to.equal(patch);
    expect(ask).toHaveBeenCalledWith(forkQuestion(patch));
  });

  it('does nothing when the question is cancelled', () => {
    const fork = vi.fn(() => Promise.resolve());
    const confirm = vi.fn(() => false);
    const { container } = render(<ForkButton patch={patch} fork={fork} confirm={confirm} />);
    fireEvent.click(container.querySelector('#fork-button'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(fork).not.toHaveBeenCalled();
    expect(container.querySelector('#fork-button').textContent).to.equal('FORK');
  });

  it('names the patch in the question and says the original is not changed', () => {
    const text = forkQuestion(patch);
    expect(text.startsWith('Fork "Echo"?')).to.equal(true);
    expect(text).to.contain('private copy of the patch in your account');
    expect(text).to.contain('The original is not changed.');
  });

  it('opens the copy on its Code tab', async () => {
    const fetchMock = vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, seoName: 'Echo_fork_' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const navigate = vi.fn();
    const { container } = render(<ForkButton patch={patch} navigate={navigate} confirm={() => true} />);
    fireEvent.click(container.querySelector('#fork-button'));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/patch/Echo_fork_#Code'));
    expect(fetchMock).toHaveBeenCalled();
  });

  it('shows why a fork failed and lets the user try again', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fork = () => Promise.reject(new Error('Access denied (1).'));
    const { container } = show({ patch, signedIn: true, showButton: true, fork });
    fireEvent.click(container.querySelector('#fork-button'));
    await waitFor(() => expect(container.querySelector('.fork-error').textContent).to.equal('Access denied (1).'));
    expect(container.querySelector('#fork-button').disabled).to.equal(false);
  });

  it('leaves the Fork button out by default (it is on the Code tab), keeping the count and the link', () => {
    const forked = { ...patch, forkCount: 2, forkOf: { seoName: 'Orig', name: 'Orig', author: { name: 'Zed Q' } } };
    const c = show({ patch: forked, signedIn: true, showButton: false });
    expect(c.container.querySelector('#fork-button')).to.equal(null);
    expect(c.container.querySelector('#fork-count').textContent).to.equal('2 forks');
    expect(c.container.querySelector('#fork-of a').getAttribute('href')).to.equal('/patch/Orig');
    cleanup();
    expect(show({ patch: forked, signedIn: true, showButton: true }).container.querySelector('#fork-button')).to.exist;
  });

  it('links the author of the original to the author page', () => {
    const forked = { ...patch, forkOf: { seoName: 'Orig', name: 'Orig', author: { name: 'Zed Q' } } };
    expect(show({ patch: forked }).container.querySelector('.fork-of-author').getAttribute('href')).to.equal('/patches/authors/Zed%20Q');
  });
});
