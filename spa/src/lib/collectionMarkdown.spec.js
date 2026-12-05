import { describe, it, expect } from 'vitest';
import { renderCollection, parseVideo, safeUrl, embeddedPatchNames } from './collectionMarkdown';

const html = markdown => renderCollection(markdown).filter(b => b.type === 'html').map(b => b.html).join('');

describe('collectionMarkdown', () => {
  it('renders markdown', () => {
    expect(html('# Title\n\nSome **bold** and *italic* text.\n\n- one\n- two')).toMatch(/<h1>Title<\/h1>[\s\S]*<strong>bold<\/strong>[\s\S]*<em>italic<\/em>[\s\S]*<li>one<\/li>/);
  });

  it('never renders raw HTML: it comes out as text', () => {
    const out = html('<script>alert(1)</script>\n\nHi <b onclick="x()">there</b> <img src=x onerror=alert(1)>\n\n<iframe src="https://evil.example"></iframe>\n\n<div>block</div>');
    expect(out).not.toMatch(/<(script|b|img|iframe|div)[\s>]/);
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain('&lt;b onclick');
  });

  it('keeps only safe links and images', () => {
    const out = html('[a](javascript:alert(1)) [b](https://example.com/x) [c](/patch/Foo) [d](data:text/html;base64,AAAA) [m](mailto:a@b.c)\n\n![i](data:image/png;base64,AAAA) ![j](javascript:x) ![k](/api/collections/media/0123456789abcdef.png) ![l](https://example.com/a.png)');
    expect(out).not.toMatch(/(href|src)="(javascript|data):/i); // refused addresses stay as inert text
    expect(out).toContain('<a href="https://example.com/x" rel="noopener noreferrer" target="_blank">b</a>');
    expect(out).toContain('<a href="/patch/Foo">c</a>');
    expect(out).toContain('href="mailto:a@b.c"');
    expect(out).toContain('src="/api/collections/media/0123456789abcdef.png"');
    expect(out).toContain('src="https://example.com/a.png"');
    expect((out.match(/<img /g) || []).length).toBe(2);
  });

  it('turns embeds on their own line into blocks, in order', () => {
    const blocks = renderCollection('Intro\n\n{{patch: Big_Delay}}\n\n{{video: https://youtu.be/dQw4w9WgXcQ}}\n\n{{audio: /api/collections/media/0123456789abcdef.mp3}}\n\nEnd');
    expect(blocks.map(b => b.type)).toEqual([ 'html', 'patch', 'video', 'audio', 'html' ]);
    expect(blocks[1].name).toBe('Big_Delay');
    expect(blocks[2]).toMatchObject({ provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' });
    expect(blocks[3].src).toBe('/api/collections/media/0123456789abcdef.mp3');
    expect(embeddedPatchNames('{{patch: A}}\n\n{{patch: B}}\n\n{{patch: A}}')).toEqual([ 'A', 'B' ]);
  });

  it('does not treat embeds in code or in the middle of text as embeds', () => {
    const blocks = renderCollection('```\n{{patch: X}}\n```\n\nText {{patch: Y}} more\n\n`{{video: https://youtu.be/dQw4w9WgXcQ}}`');
    expect(blocks.every(b => b.type === 'html')).toBe(true);
  });

  it('shows a video that is not allowed as text, never as a frame', () => {
    const blocks = renderCollection('{{video: https://evil.example/watch?v=dQw4w9WgXcQ}}\n\n{{audio: https://example.com/a.mp3}}');
    expect(blocks.every(b => b.type === 'html')).toBe(true);
    expect(blocks[0].html).toContain('Video not shown');
  });

  it('allows only YouTube and Vimeo over https', () => {
    expect(parseVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ').src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(parseVideo('https://youtube.com/embed/dQw4w9WgXcQ')).not.toBeNull();
    expect(parseVideo('https://vimeo.com/123456').src).toBe('https://player.vimeo.com/video/123456');
    expect(parseVideo('https://player.vimeo.com/video/123456')).not.toBeNull();
    [ 'http://youtu.be/dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://evil.example/', 'javascript:alert(1)', 'https://youtu.be/short', 'https://vimeo.com/abc', 'https://u:p@vimeo.com/1', 'nonsense' ]
      .forEach(url => expect(parseVideo(url), url).toBeNull());
  });

  it('safeUrl refuses protocol-relative and script addresses', () => {
    expect(safeUrl('//evil.example/x')).toBeNull();
    expect(safeUrl('JaVaScRiPt:alert(1)')).toBeNull();
    expect(safeUrl('/ok/path')).toBe('/ok/path');
    expect(safeUrl('mailto:a@b.c', { image: true })).toBeNull();
  });
});
