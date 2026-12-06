import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { fireEvent } from '@testing-library/react';
import CollectionBody from './CollectionBody';

afterEach(cleanup);

const cards = [ { name: 'Big Delay', seoName: 'Big_Delay', author: { name: 'Alice' }, description: 'Echoes' } ];
const show = narrative => render(<MemoryRouter><CollectionBody narrative={narrative} cards={cards} /></MemoryRouter>).container;

describe('CollectionBody', () => {
  it('renders a patch card linking to the patch, by seoName or name', () => {
    const c = show('{{patch: Big_Delay}}\n\n{{patch: Big Delay}}\n\n{{patch: Gone}}');
    const links = c.querySelectorAll('a.collection-patch-card');
    expect(links.length).toBe(2);
    expect(links[0].getAttribute('href')).toBe('/patch/Big_Delay');
    expect(links[0].textContent).toContain('Big Delay');
    expect(links[0].textContent).toContain('by Alice');
    expect(c.querySelector('.collection-patch-missing').textContent).toContain('Gone');
  });

  it('builds the iframe for an allowed video and a player for audio', () => {
    const c = show('{{video: https://vimeo.com/123456}}\n\n{{audio: /api/collections/media/0123456789abcdef.ogg}}');
    expect(c.querySelector('iframe').getAttribute('src')).toBe('https://player.vimeo.com/video/123456');
    expect(c.querySelector('audio').getAttribute('src')).toBe('/api/collections/media/0123456789abcdef.ogg');
  });

  it('puts no author markup in the page: no script, no frame, no handler', () => {
    const c = show('<script>window.x=1</script> <iframe src="https://evil.example"></iframe>\n\n{{video: https://evil.example/v}}\n\n<a href="javascript:alert(1)" onclick="x()">x</a>');
    expect(c.querySelector('script')).toBeNull();
    expect(c.querySelector('iframe')).toBeNull();
    expect(c.querySelector('[onclick]')).toBeNull();
    expect(c.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it('opens the author page from the author on a patch card, not the patch (issue110)', () => {
    let where;
    const Where = () => { where = useLocation(); return null; };
    const c = render(
      <MemoryRouter initialEntries={['/collections/x']}>
        <Routes><Route path="*" element={<><Where /><CollectionBody narrative="{{patch: Big_Delay}}" cards={cards} /></>} /></Routes>
      </MemoryRouter>).container;
    const author = c.querySelector('.collection-patch-author');
    expect(author.dataset.authorHref).toBe('/patches/authors/Alice');
    fireEvent.click(author);
    expect(where.pathname).toBe('/patches/authors/Alice');
  });
});
