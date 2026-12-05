'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const { checkGithubUrl } = require('./github-url');

/**
 * The optional author profile kept on a user: `blurb`, `website`, `soundcloud`, `bandcamp`, `github`, `community` and `avatar`.
 *
 *   user.blurb    string, plain text, at most BLURB_MAX_LENGTH characters (absent when empty)
 *   user.website  string, an http or https URL, at most WEBSITE_MAX_LENGTH characters (absent when empty)
 *   user.soundcloud, user.bandcamp  string, an https URL on soundcloud.com / on bandcamp.com or a subdomain, at most SOCIAL_MAX_LENGTH characters (absent when empty)
 *   user.github   string, an https URL on github.com, at most 255 characters (absent when empty)
 *   user.community  string, a community.rebeltech.org username: letters, digits, `_`, `.` and `-`, at most COMMUNITY_MAX_LENGTH (absent when empty)
 *   user.avatar   { name, type, version }: the file `<UPLOAD_PATH>/avatars/<name>`, its image type, a cache-busting id
 *
 * The avatar is an image of a type this module recognises by its first bytes (never by the name or the type the
 * client claims), at most `config.uploads.maxAvatarBytes`. It is served with the type found here, `nosniff` and a
 * `sandbox` content security policy, so it is never HTML, script or SVG.
 */

const BLURB_MAX_LENGTH = 500;
const WEBSITE_MAX_LENGTH = 255;
const SOCIAL_MAX_LENGTH = 255;
const COMMUNITY_MAX_LENGTH = 40;
const AVATAR_DIR = 'avatars';

const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const notValid = (field, message) => ({ public: true, status: 400, type: 'not_valid', field, message });

/**
 * @param {*} value
 * @return {?string} the cleaned blurb, null for none (empty or null)
 * @throws a public 400 error for a value that is not acceptable
 */
const cleanBlurb = value => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw notValid('blurb', 'The blurb must be text.');
  }
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text)) {
    throw notValid('blurb', 'The blurb must be plain text.');
  }
  if (text.length > BLURB_MAX_LENGTH) {
    throw notValid('blurb', `The blurb can be at most ${BLURB_MAX_LENGTH} characters.`);
  }
  return text || null;
};

/**
 * @param {*} value
 * @return {?string} the website, null for none (empty or null)
 * @throws a public 400 error for a value that is not acceptable
 */
const cleanWebsite = value => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw notValid('website', 'The website must be a URL.');
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  if (text.length > WEBSITE_MAX_LENGTH) {
    throw notValid('website', `The website can be at most ${WEBSITE_MAX_LENGTH} characters.`);
  }
  let url;
  try {
    url = new URL(text);
  } catch (e) {
    throw notValid('website', 'The website must be a URL starting with http:// or https://.');
  }
  if (!/^https?:\/\/[^\s<>"'\\]+$/i.test(text) || (url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
    throw notValid('website', 'The website must be a URL starting with http:// or https://.');
  }
  if (url.username || url.password) {
    throw notValid('website', 'The website cannot contain a user name or password.');
  }
  return text;
};

/**
 * Makes the cleaner for a social link: an https URL, at most SOCIAL_MAX_LENGTH characters, no user name or password,
 * whose host `hostOk` accepts.
 */
const socialCleaner = (field, label, hostOk) => value => {
  if (value === null || value === undefined) {
    return null;
  }
  const bad = `The ${label} link must be an https:// URL on ${label === 'SoundCloud' ? 'soundcloud.com' : 'bandcamp.com'}.`;
  if (typeof value !== 'string') {
    throw notValid(field, bad);
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  if (text.length > SOCIAL_MAX_LENGTH) {
    throw notValid(field, `The ${label} link can be at most ${SOCIAL_MAX_LENGTH} characters.`);
  }
  if (!/^https:\/\/[^\s<>"'\\]+$/.test(text)) { // case-sensitive scheme
    throw notValid(field, bad);
  }
  let url;
  try {
    url = new URL(text);
  } catch (e) {
    throw notValid(field, bad);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hostOk(url.hostname)) {
    throw notValid(field, bad);
  }
  return text;
};

const cleanSoundcloud = socialCleaner('soundcloud', 'SoundCloud', host => host === 'soundcloud.com' || host === 'www.soundcloud.com');
const cleanBandcamp = socialCleaner('bandcamp', 'Bandcamp', host => /^([a-z0-9-]+\.)*bandcamp\.com$/.test(host) && !host.startsWith('.'));

const cleanGithub = value => {
  try {
    return checkGithubUrl(value);
  } catch (e) {
    throw notValid('github', e.message);
  }
};

/** The community username: only the name is stored; the link to the community page is built from it. */
const cleanCommunity = value => {
  const bad = 'The community username can only have letters, digits, underscore, dot and hyphen.';
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw notValid('community', bad);
  }
  const text = value.trim();
  if (!text) {
    return null;
  }
  if (text.length > COMMUNITY_MAX_LENGTH) {
    throw notValid('community', `The community username can be at most ${COMMUNITY_MAX_LENGTH} characters.`);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(text)) {
    throw notValid('community', bad);
  }
  return text;
};

/** The image type of the first bytes of a file, or null. */
const sniffImageType = buffer => {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('latin1'))) {
    return 'image/gif';
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
};

const avatarRoot = () => path.resolve(config.uploads.path, AVATAR_DIR);

/** The path of a stored avatar file; null unless the name is one this module makes (`<digits>-<hex>.<ext>`). */
const avatarPath = name => {
  if (typeof name !== 'string' || !/^\d+-[a-f0-9]{16}\.(png|jpg|gif|webp)$/.test(name)) {
    return null;
  }
  return path.join(avatarRoot(), name);
};

/**
 * Checks an avatar upload and stores it.
 *
 * @param {number} wpUserId
 * @param {?Buffer} buffer - the file, null when the client sent none
 * @param {boolean} truncated - the file went over the size limit
 * @return {{ name: string, type: string, version: string }} what to store as `user.avatar`
 * @throws a public 400 error
 */
const storeAvatar = (wpUserId, buffer, truncated) => {
  if (!buffer || !buffer.length) {
    throw { public: true, status: 400, message: 'No avatar uploaded.' };
  }
  if (truncated || buffer.length > config.uploads.maxAvatarBytes) {
    throw notValid('avatar', `The avatar can be at most ${config.uploads.maxAvatarBytes} bytes.`);
  }
  const type = sniffImageType(buffer);
  if (!type) {
    throw notValid('avatar', 'The avatar must be a PNG, JPEG, GIF or WebP image.');
  }
  const version = crypto.randomBytes(8).toString('hex');
  const name = `${wpUserId}-${version}.${IMAGE_TYPES[type]}`;
  fs.mkdirSync(avatarRoot(), { recursive: true, mode: 0o775 });
  fs.writeFileSync(avatarPath(name), buffer, { mode: 0o664 });
  return { name, type, version };
};

/** Deletes a stored avatar file (not an error when it is gone). */
const removeAvatar = avatar => {
  const file = avatar && avatarPath(avatar.name);
  if (file) {
    fs.rmSync(file, { force: true });
  }
};

/** The URL path the avatar is served from, with the version so a new avatar is not served from a cache. */
const avatarUrl = user => (user.avatar && user.avatar.version ? `/api/users/${user.wpUserId}/avatar?v=${user.avatar.version}` : undefined);

/**
 * The profile fields of a user as the API shows them (only those that are set).
 *
 * @return {{ blurb?: string, website?: string, avatarUrl?: string }}
 */
const publicProfile = user => {
  const profile = {};
  if (user.blurb) {
    profile.blurb = user.blurb;
  }
  if (user.website) {
    profile.website = user.website;
  }
  if (user.soundcloud) {
    profile.soundcloud = user.soundcloud;
  }
  if (user.bandcamp) {
    profile.bandcamp = user.bandcamp;
  }
  if (user.github) {
    profile.github = user.github;
  }
  if (user.community) {
    profile.community = user.community;
  }
  const url = avatarUrl(user);
  if (url) {
    profile.avatarUrl = url;
  }
  return profile;
};

module.exports = {
  BLURB_MAX_LENGTH,
  WEBSITE_MAX_LENGTH,
  cleanBlurb,
  cleanWebsite,
  cleanSoundcloud,
  cleanBandcamp,
  cleanGithub,
  cleanCommunity,
  COMMUNITY_MAX_LENGTH,
  SOCIAL_MAX_LENGTH,
  sniffImageType,
  avatarPath,
  storeAvatar,
  removeAvatar,
  publicProfile,
};
