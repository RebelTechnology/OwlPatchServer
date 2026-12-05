// Renders a collection's narrative (docs/api.md, "Collections"): markdown to blocks the page shows.
//
// Raw HTML is never rendered: markdown-it runs with `html: false`, so a tag in the text comes out as escaped text.
// Links and images are limited to https, http, mailto and the site's own paths, so no `javascript:` or `data:`
// address becomes a link or an image. The three embeds sit alone on a line outside code:
//
//   {{patch: Name}}   a patch card      {{video: URL}}   YouTube or Vimeo      {{audio: PATH}}   an uploaded audio file
//
// The result is a list of blocks: { type: 'html', html } (safe: made by the renderer from escaped text),
// { type: 'patch', name }, { type: 'video', src, provider } and { type: 'audio', src }. The page puts the video in
// an iframe it builds itself, so no markup from the author ever reaches the page except through this renderer.
import MarkdownIt from 'markdown-it';

const EMBED_LINE = /^\s*\{\{\s*(patch|video|audio)\s*:\s*(.*?)\s*\}\}\s*$/;
const AUDIO_PATH = /^\/api\/collections\/media\/[a-f0-9]{16}\.(?:mp3|ogg|wav|flac|m4a)$/;

// The player for a video address: https on YouTube or Vimeo only (the same rules as the API's lib/collections.js).
export const parseVideo = value => {
  let url;
  try {
    url = new URL(value);
  } catch(e) {
    return null;
  }
  if(url.protocol !== 'https:' || url.username || url.password || url.port){
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let id = null;
  if(host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com'){
    const embed = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(url.pathname);
    id = url.pathname === '/watch' ? url.searchParams.get('v') : embed && embed[1];
  } else if(host === 'youtu.be'){
    id = url.pathname.slice(1);
  }
  if(id !== null){
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if(host === 'vimeo.com' || host === 'player.vimeo.com'){
    const match = /^\/(?:video\/)?(\d{1,12})$/.exec(url.pathname);
    return match ? { provider: 'vimeo', src: `https://player.vimeo.com/video/${match[1]}` } : null;
  }
  return null;
};

// An address that may be linked or shown as an image: http(s), mailto (links only), or a path on this site.
export const safeUrl = (value, { image = false } = {}) => {
  const url = String(value || '').trim();
  if(/^\/(?!\/)/.test(url)){
    return url;
  }
  try {
    const parsed = new URL(url);
    if(parsed.protocol === 'https:' || parsed.protocol === 'http:' || (!image && parsed.protocol === 'mailto:')){
      return parsed.href;
    }
  } catch(e) {
    // not an address
  }
  return null;
};

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false });

// Top level only: a line that is just an embed becomes a token of its own.
md.block.ruler.before('paragraph', 'collection_embed', (state, startLine, endLine, silent) => {
  if(state.level !== 0 || state.sCount[startLine] - state.blkIndent >= 4){
    return false;
  }
  const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
  const found = EMBED_LINE.exec(line);
  if(!found){
    return false;
  }
  if(!silent){
    const token = state.push('collection_embed', '', 0);
    token.meta = { kind: found[1], value: found[2] };
    token.map = [ startLine, startLine + 1 ];
    token.block = true;
  }
  state.line = startLine + 1;
  return true;
});

// Links and images: only safe addresses; external links open with rel noopener noreferrer.
md.core.ruler.push('collection_safe_urls', state => {
  state.tokens.forEach(block => {
    (block.children || []).forEach((token, i, children) => {
      if(token.type === 'link_open'){
        const href = safeUrl(token.attrGet('href'));
        if(href){
          token.attrSet('href', href);
          if(!href.startsWith('/')){
            token.attrSet('rel', 'noopener noreferrer');
            token.attrSet('target', '_blank');
          }
        } else {
          token.attrs = (token.attrs || []).filter(([ name ]) => name !== 'href');
        }
      } else if(token.type === 'image'){
        const src = safeUrl(token.attrGet('src'), { image: true });
        if(src){
          token.attrSet('src', src);
          token.attrSet('loading', 'lazy');
        } else {
          token.type = 'text';
          token.content = token.content || '';
          children[i] = token;
        }
      }
    });
  });
});

// Blocks for a narrative: the html between the embeds, and one block per embed.
export const renderCollection = markdown => {
  const tokens = md.parse(String(markdown || ''), {});
  const blocks = [];
  let run = [];
  const flush = () => {
    if(run.length){
      blocks.push({ type: 'html', html: md.renderer.render(run, md.options, {}) });
      run = [];
    }
  };
  tokens.forEach(token => {
    if(token.type !== 'collection_embed'){
      run.push(token);
      return;
    }
    flush();
    const { kind, value } = token.meta;
    if(kind === 'patch' && value){
      blocks.push({ type: 'patch', name: value });
    } else if(kind === 'video'){
      const video = parseVideo(value);
      blocks.push(video ? { type: 'video', ...video } : { type: 'html', html: md.renderer.render(md.parse(`Video not shown: ${value}`, {}), md.options, {}) });
    } else if(kind === 'audio' && AUDIO_PATH.test(value)){
      blocks.push({ type: 'audio', src: value });
    } else {
      blocks.push({ type: 'html', html: md.renderer.render(md.parse(`Not shown: ${value}`, {}), md.options, {}) });
    }
  });
  flush();
  return blocks;
};

// The names of the patches a narrative embeds, in order, without repeats.
export const embeddedPatchNames = markdown => [ ...new Set(renderCollection(markdown).filter(block => block.type === 'patch').map(block => block.name)) ];
