'use strict';

/**
 * Collections (docs/api.md, "Collections"): the fields, their validation, and the markup of the narrative.
 *
 * The narrative is markdown. Raw HTML is never kept: `stripHtml` removes tags and comments (outside code) when a
 * collection is saved, and the SPA's renderer does not render HTML either. Three embeds sit on a line of their own:
 *
 *   {{patch: Name}}    a card for the patch with this seoName or name
 *   {{video: URL}}     a YouTube or Vimeo video (the allowlist below)
 *   {{audio: PATH}}    an uploaded audio file, `/api/collections/media/<name>`
 *
 * The same rules are in `spa/src/lib/collectionMarkdown.js`, which renders them.
 */

const TITLE_MAX = 120;
const SLUG_MAX = 60;
const NARRATIVE_MAX = 50000;
const PATCH_NAME_MAX = 100;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = [ 'media', 'new' ];
const MEDIA_PREFIX = '/api/collections/media/';
const MEDIA_NAME = '[a-f0-9]{16}\\.(?:png|jpg|gif|webp|mp3|ogg|wav|flac|m4a)';
const COVER_PATTERN = /^\/api\/collections\/media\/[a-f0-9]{16}\.(?:png|jpg|gif|webp)$/;
const AUDIO_PATTERN = new RegExp(`^${MEDIA_PREFIX}[a-f0-9]{16}\\.(?:mp3|ogg|wav|flac|m4a)$`);
const EMBED_LINE = /^\s*\{\{\s*(patch|video|audio)\s*:\s*(.*?)\s*\}\}\s*$/;

const notValid = (field, message) => ({ public: true, status: 400, type: 'not_valid', field, message });

/**
 * The embed on a line: `{ kind: 'patch'|'video'|'audio', value }`, or null.
 */
const parseEmbed = line => {
  const found = EMBED_LINE.exec(line);
  return found ? { kind: found[1], value: found[2] } : null;
};

/**
 * The player for a video URL: `{ provider, id, src }` for an https URL on YouTube or Vimeo, else null.
 * `src` is the embed address the SPA puts in an iframe.
 */
const parseVideo = value => {
  let url;
  try {
    url = new URL(value);
  } catch (e) {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let id = null;
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
    const embed = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(url.pathname);
    id = url.pathname === '/watch' ? url.searchParams.get('v') : embed && embed[1];
  } else if (host === 'youtu.be') {
    id = url.pathname.slice(1);
  }
  if (id !== null) {
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? { provider: 'youtube', id, src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const match = /^\/(?:video\/)?(\d{1,12})$/.exec(url.pathname);
    return match ? { provider: 'vimeo', id: match[1], src: `https://player.vimeo.com/video/${match[1]}` } : null;
  }
  return null;
};

/** Whether `value` is the path of an uploaded audio file. */
const isAudioPath = value => AUDIO_PATTERN.test(value);

const TAG = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?>/g;
const BLOCKS = /<(script|style|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

/** Removes HTML from a stretch of text that has no code fences. Inline code spans are kept as written. */
const stripChunk = text => {
  const clean = part => part.replace(COMMENT, '').replace(BLOCKS, '').replace(TAG, '');
  // Backtick runs open and close a code span when the run lengths match.
  let out = '';
  let rest = text;
  for (;;) {
    const open = /(`+)/.exec(rest);
    if (!open) {
      return out + clean(rest);
    }
    const close = rest.indexOf(open[1], open.index + open[1].length);
    if (close === -1) {
      return out + clean(rest);
    }
    const end = close + open[1].length;
    out += clean(rest.slice(0, open.index)) + rest.slice(open.index, end);
    rest = rest.slice(end);
  }
};

/**
 * Removes raw HTML (tags, comments, script and style blocks) from markdown, except in fenced code blocks and
 * code spans. Autolinks (`<https://...>`) stay.
 */
const stripHtml = markdown => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let chunk = [];
  let fence = null;
  const flush = () => {
    if (chunk.length) {
      out.push(...stripChunk(chunk.join('\n')).split('\n'));
      chunk = [];
    }
  };
  lines.forEach(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(line);
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) {
        fence = null;
      }
    } else if (marker) {
      flush();
      fence = marker[1];
      out.push(line);
    } else {
      chunk.push(line);
    }
  });
  flush();
  return out.join('\n');
};

/** The embeds of a narrative, outside code fences: `[{ kind, value }]` in order. */
const embedsOf = markdown => {
  const found = [];
  let fence = null;
  markdown.split('\n').forEach(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) {
        fence = null;
      }
      return;
    }
    if (marker) {
      fence = marker[1];
      return;
    }
    const embed = parseEmbed(line);
    if (embed) {
      found.push(embed);
    }
  });
  return found;
};

const slugify = title => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');

/**
 * Validates the editable fields of a collection body.
 *
 * @param {Object} body - { title, narrative?, cover?, published?, slug? }
 * @param {boolean} isCreate - on create the slug may be given or comes from the title; on update it is not read
 * @return {{ title, narrative, cover, published, patches, slug? }} the cleaned fields; `patches` is the names embedded in the narrative
 * @throws a public 400 error naming the field
 */
const clean = (body, isCreate) => {
  if (!body || typeof body !== 'object') {
    throw notValid('title', 'A title is required.');
  }
  const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
  if (!title) {
    throw notValid('title', 'A title is required.');
  }
  if (title.length > TITLE_MAX) {
    throw notValid('title', `The title can be at most ${TITLE_MAX} characters.`);
  }
  if (body.narrative !== undefined && body.narrative !== null && typeof body.narrative !== 'string') {
    throw notValid('narrative', 'The narrative must be text.');
  }
  const raw = body.narrative || '';
  if (raw.length > NARRATIVE_MAX) {
    throw notValid('narrative', `The narrative can be at most ${NARRATIVE_MAX} characters.`);
  }
  const narrative = stripHtml(raw);
  const patches = [];
  embedsOf(narrative).forEach(({ kind, value }) => {
    if (kind === 'video' && !parseVideo(value)) {
      throw notValid('narrative', 'Videos can only be embedded from YouTube or Vimeo, by their https address.');
    }
    if (kind === 'audio' && !isAudioPath(value)) {
      throw notValid('narrative', 'Audio must be a file uploaded to the collections.');
    }
    if (kind === 'patch') {
      if (!value || value.length > PATCH_NAME_MAX) {
        throw notValid('narrative', 'A patch embed needs the name of a patch.');
      }
      if (!patches.includes(value)) {
        patches.push(value);
      }
    }
  });
  let cover = null;
  if (body.cover !== undefined && body.cover !== null && body.cover !== '') {
    if (typeof body.cover !== 'string' || !COVER_PATTERN.test(body.cover)) {
      throw notValid('cover', 'The cover must be an image uploaded to the collections.');
    }
    cover = body.cover;
  }
  if (body.published !== undefined && typeof body.published !== 'boolean') {
    throw notValid('published', 'published must be true or false.');
  }
  const fields = { title, narrative, cover, published: body.published === true, patches };
  if (isCreate) {
    const slug = body.slug === undefined || body.slug === null || body.slug === '' ? slugify(title) : body.slug;
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug) || slug.length > SLUG_MAX || RESERVED_SLUGS.includes(slug)) {
      throw notValid('slug', 'The slug can have lowercase letters, digits and single hyphens, at most 60 characters.');
    }
    fields.slug = slug;
  }
  return fields;
};

/**
 * The uploaded media files a collection refers to (names), in its cover and anywhere in its narrative. Code
 * blocks count too: keeping a file that is only mentioned is safer than deleting one that is shown.
 */
const mediaOf = doc => {
  const found = new Set();
  const pattern = new RegExp(MEDIA_PREFIX.replace(/\//g, '\\/') + '(' + MEDIA_NAME + ')', 'g');
  [ doc && doc.cover, doc && doc.narrative ].forEach(text => {
    if (typeof text === 'string') {
      for (const match of text.matchAll(pattern)) {
        found.add(match[1]);
      }
    }
  });
  return found;
};

module.exports = { mediaOf, clean, stripHtml, parseVideo, parseEmbed, embedsOf, isAudioPath, slugify, MEDIA_PREFIX, MEDIA_NAME, SLUG_PATTERN };
