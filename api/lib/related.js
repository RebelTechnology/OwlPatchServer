'use strict';

/**
 * "More like this" (DEL16): the published patches that share tags with a patch or have the same author.
 *
 * Score: 2 for each shared tag (compared without regard to case) and 1 for the same author. Highest first; a tie
 * goes to the patch with more stars, then the newer one, then the name, so the order is stable.
 */

const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 24;

const norm = tag => String(tag).trim().toLowerCase();

const tagSet = patch => new Set((Array.isArray(patch.tags) ? patch.tags : []).filter(t => typeof t === 'string' && t.trim()).map(norm));

/** The spellings of the patch's tags to query for: as stored, lower case and capitalised. */
const tagVariants = patch => {
  const out = new Set();
  (Array.isArray(patch.tags) ? patch.tags : []).filter(t => typeof t === 'string' && t.trim()).forEach(tag => {
    const t = tag.trim();
    out.add(t);
    out.add(t.toLowerCase());
    out.add(t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
  });
  return [ ...out ];
};

/** `?limit=`: a whole number from 1 to MAX_LIMIT, DEFAULT_LIMIT when absent or not valid. */
const parseLimit = value => {
  const n = /^\d+$/.test(String(value)) ? parseInt(value, 10) : DEFAULT_LIMIT;
  return Math.min(Math.max(n, 1), MAX_LIMIT);
};

/**
 * @param {Object} patch - the patch the row is for
 * @param {Array<Object>} candidates - published patches (summaries); the patch itself is left out here too
 * @param {number} limit
 * @return {Array<Object>} summaries with `sharedTags` (the candidate's own spelling) and `sameAuthor`
 */
const rank = (patch, candidates, limit) => {
  const mine = tagSet(patch);
  const authorId = patch.author && patch.author.wordpressId;
  const hasId = typeof authorId === 'number';
  // A patch whose author has no WordPress ID is matched by the author's name (issue79).
  const authorName = !hasId && patch.author && typeof patch.author.name === 'string' && patch.author.name.trim() ? patch.author.name : null;
  return candidates
    .filter(c => c && c.published === true && String(c._id) !== String(patch._id))
    .map(c => {
      const sharedTags = (Array.isArray(c.tags) ? c.tags : []).filter(t => typeof t === 'string' && mine.has(norm(t)));
      const sameAuthor = !!c.author && (hasId ? c.author.wordpressId === authorId : (!!authorName && c.author.name === authorName));
      return { c, sharedTags, sameAuthor, score: sharedTags.length * 2 + (sameAuthor ? 1 : 0) };
    })
    .filter(e => e.score > 0)
    .sort((a, b) => b.score - a.score
      || ((b.c.starList || []).length - (a.c.starList || []).length)
      || ((b.c.creationTimeUtc || 0) - (a.c.creationTimeUtc || 0))
      || String(a.c.name).localeCompare(String(b.c.name)))
    .slice(0, limit)
    .map(e => Object.assign({}, e.c, { sharedTags: e.sharedTags, sameAuthor: e.sameAuthor }));
};

module.exports = { DEFAULT_LIMIT, MAX_LIMIT, parseLimit, tagVariants, rank };
