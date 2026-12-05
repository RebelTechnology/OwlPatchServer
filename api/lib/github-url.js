'use strict';

/**
 * The one check for a GitHub link, shared by the author profile (`user.github`) and the patch (`patch.githubUrl`):
 * an `https://` URL on github.com or www.github.com (a repository, a page, a file or an issue), nothing else.
 */

const GITHUB_URL_MAX_LENGTH = 255;

/**
 * @param {*} value
 * @return {?string} the trimmed link, null for none (empty or null)
 * @throws {{ message: string }} when the value is not an https link on github.com; `message` says why
 */
const checkGithubUrl = value => {
  const bad = 'The GitHub link must be an https:// URL on github.com.';
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw { message: bad };
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  if (text.length > GITHUB_URL_MAX_LENGTH) {
    throw { message: `The GitHub link can be at most ${GITHUB_URL_MAX_LENGTH} characters.` };
  }
  if (!/^https:\/\/[^\s<>"'\\]+$/.test(text)) { // case-sensitive scheme
    throw { message: bad };
  }
  let url;
  try {
    url = new URL(text);
  } catch (e) {
    throw { message: bad };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')) {
    throw { message: bad };
  }
  return text;
};

module.exports = { GITHUB_URL_MAX_LENGTH, checkGithubUrl };
