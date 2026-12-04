'use strict';

/**
 * Licence detection in text: SPDX identifiers, licence header text and licence names.
 * Pure functions, no I/O. `scan(text, kind)` returns the evidence found:
 * [{ licence, source, line, quote }] with `source` one of 'spdx', 'header' (licence text or name in a source file)
 * or 'description' (kind 'description': a licence name in prose).
 *
 * A licence whose version or variant the text does not give is not guessed: it is reported as a
 * `LicenseRef-<family>-unspecified` identifier, for the operator to look at.
 */

const DEPRECATED = {
  'GPL-1.0': 'GPL-1.0-only',
  'GPL-2.0': 'GPL-2.0-only',
  'GPL-3.0': 'GPL-3.0-only',
  'LGPL-2.0': 'LGPL-2.0-only',
  'LGPL-2.1': 'LGPL-2.1-only',
  'LGPL-3.0': 'LGPL-3.0-only',
  'AGPL-1.0': 'AGPL-1.0-only',
  'AGPL-3.0': 'AGPL-3.0-only',
  'GPL-1.0+': 'GPL-1.0-or-later',
  'GPL-2.0+': 'GPL-2.0-or-later',
  'GPL-3.0+': 'GPL-3.0-or-later',
  'LGPL-2.0+': 'LGPL-2.0-or-later',
  'LGPL-2.1+': 'LGPL-2.1-or-later',
  'LGPL-3.0+': 'LGPL-3.0-or-later',
  'AGPL-3.0+': 'AGPL-3.0-or-later',
};

const MAX_QUOTE = 160;

const clip = s => (s.length > MAX_QUOTE ? `${s.slice(0, MAX_QUOTE - 3)}...` : s);

/** Normalises one SPDX expression: deprecated identifiers become their current form. */
const normaliseSpdx = expression => expression
  .trim()
  .replace(/[()]/g, ' ')
  .split(/\s+/)
  .filter(Boolean)
  .map(tok => DEPRECATED[tok] || tok)
  .join(' ')
  .replace(/\s+/g, ' ');

/**
 * The text with comment markers removed and whitespace collapsed, and for each character of it the (1-based) line
 * it came from.
 */
const flatten = text => {
  const lines = text.split(/\r?\n/);
  let out = '';
  const lineOf = [];
  lines.forEach((raw, i) => {
    const stripped = raw
      .replace(/^\s*(?:\/\*+|\*+\/?|\/\/+!?|#+|;+|--+|%+|<!--)\s?/, '')
      .replace(/\s*(?:\*+\/|-->)\s*$/, '')
      .trim();
    if (!stripped) {
      return;
    }
    const words = stripped.split(/\s+/).join(' ');
    if (out) {
      out += ' ';
      lineOf.push(i + 1);
    }
    out += words;
    for (let k = 0; k < words.length; k++) {
      lineOf.push(i + 1);
    }
  });
  return { text: out, lineOf };
};

const num = v => (/^\d+$/.test(v) ? `${v}.0` : v);

/** "later" within the text following a GPL-family name. */
const orLater = after => /^[^.;]{0,120}?\b(?:or|and\/or)\s+(?:\(at your option\)\s+)?(?:any\s+|a\s+)?later\b/i.test(after)
  || /^[^.;]{0,120}?\(at your option\)\s+any\s+later/i.test(after);

const gplId = (family, version, later, after) => {
  const fam = { '': 'GPL', lesser: 'LGPL', library: 'LGPL', affero: 'AGPL' }[family.toLowerCase()];
  const known = { GPL: ['1.0', '2.0', '3.0'], LGPL: ['2.0', '2.1', '3.0'], AGPL: ['1.0', '3.0'] }[fam];
  if (!version || !known.includes(version)) {
    return `LicenseRef-${fam}-unspecified`;
  }
  const suffix = later === true || (later === undefined && orLater(after)) ? 'or-later' : 'only';
  return `${fam}-${version}-${suffix}`;
};

/**
 * The matchers: each has a regex (global, case-insensitive unless it says otherwise) and `id(match, ctx)`, the SPDX
 * identifier it gives (or null to skip the match). `ctx` is { text, end } for looking past the match.
 */
const MATCHERS = [
  {
    // "GNU [Lesser|Library|Affero] General Public License ... version N ... or later"
    re: /\b(?:GNU\s+)?(Affero\s+|Lesser\s+|Library\s+)?General\s+Public\s+Licen[sc]e\b/gi,
    id: (m, ctx) => {
      const after = ctx.text.slice(ctx.end, ctx.end + 200);
      const v = /^[^.]{0,100}?\b(?:version|v\.?)\s*(\d(?:\.\d)?)/i.exec(after) || /^\s*,?\s*(?:\(\w+\)\s*)?(?:version|v\.?)\s*(\d(?:\.\d)?)/i.exec(after);
      const tail = v ? after.slice(v[0].length) : after;
      return gplId((m[1] || '').trim(), v ? num(v[1]) : '', undefined, tail);
    },
  },
  {
    // GPL, GPLv3, GPL-3.0, GPL 2+, LGPL 2.1, AGPLv3 (upper case only: "gpl" is too often a word)
    re: /\b(AGPL|LGPL|GPL)(?:[\s-]*v?\s*(\d(?:\.\d)?)(?![\d.]*\d))?(\+|[- ]or[- ]later|[- ]only)?(?![A-Za-z0-9_])/g,
    id: (m, ctx) => {
      const fam = { GPL: '', LGPL: 'Lesser', AGPL: 'Affero' }[m[1]];
      const later = m[3] === undefined ? undefined : /^(\+|.*later)$/.test(m[3]);
      return gplId(fam, m[2] ? num(m[2]) : '', later, ctx.text.slice(ctx.end, ctx.end + 120));
    },
  },
  {
    re: /\bMozilla\s+Public\s+Licen[sc]e(?:,?\s*(?:version|v\.?)?\s*(\d(?:\.\d)?))?/gi,
    id: m => (m[1] && num(m[1]) === '2.0' ? 'MPL-2.0' : m[1] && num(m[1]) === '1.1' ? 'MPL-1.1' : 'LicenseRef-MPL-unspecified'),
  },
  {
    re: /\bApache(?:\s+Software)?\s+Licen[sc]e(?:,?\s*(?:version|v\.?)?\s*(\d(?:\.\d)?))?|\bApache[- ]2(?:\.0)?(?![\d.])/gi,
    id: m => {
      const v = m[1] || (/2/.test(m[0].slice(-3)) ? '2.0' : '');
      return num(v || '') === '2.0' ? 'Apache-2.0' : num(v || '') === '1.1' ? 'Apache-1.1' : 'LicenseRef-Apache-unspecified';
    },
  },
  {
    re: /\bBoost\s+Software\s+Licen[sc]e\b/gi,
    id: () => 'BSL-1.0',
  },
  {
    re: /\bMIT\s+(?:Licen[sc]e|licen[sc]ed)\b|\bThe\s+MIT\s+Licen[sc]e\b|\bLicen[sc]ed\s+under\s+(?:the\s+)?MIT\b|\bMIT\s*\/\s*X11\b/gi,
    id: () => 'MIT',
  },
  {
    re: /Permission is hereby granted, free of charge, to any person obtaining a copy of this software/gi,
    id: () => 'MIT',
  },
  {
    re: /Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted/gi,
    id: () => 'ISC',
  },
  {
    re: /Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely/gi,
    id: () => 'Zlib',
  },
  {
    re: /\bThis is free and unencumbered software released into the public domain/gi,
    id: () => 'Unlicense',
  },
  {
    re: /\bWTFPL\b|\bDo What The Fuck You Want To Public Licen[sc]e\b/gi,
    id: () => 'WTFPL',
  },
  {
    // BSD header: the conditions give the clause count
    re: /Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met/gi,
    id: (m, ctx) => {
      const body = ctx.text.slice(ctx.end, ctx.end + 1200);
      if (/advertising materials/i.test(body)) {
        return 'BSD-4-Clause';
      }
      return /neither the name|endorse or promote|may be used to endorse/i.test(body) ? 'BSD-3-Clause' : 'BSD-2-Clause';
    },
  },
  {
    re: /\b(?:([234])[- ]clause\s+BSD(?:\s+Licen[sc]e)?|BSD[- ]?([234])[- ]?Clause)\b/gi,
    id: m => `BSD-${m[1] || m[2]}-Clause`,
  },
  {
    re: /\bBSD(?:[- ]style)?\s+Licen[sc]e(?:d)?\b|\bBSD[- ]licen[sc]ed\b|\bLicen[sc]ed\s+under\s+(?:the\s+)?(?:new\s+|modified\s+|simplified\s+)?BSD\b/gi,
    id: () => 'LicenseRef-BSD-unspecified',
  },
  {
    // Creative Commons: "CC0", "CC BY-SA 4.0", "CC-BY-NC-ND-3.0", "Creative Commons Attribution-ShareAlike 4.0"
    re: /\bCC[- ]?0\b(?:[- ]1\.0)?|\bCreative\s+Commons\s+Zero\b|\bCC0\b/gi,
    id: () => 'CC0-1.0',
  },
  {
    re: /\bCC[- ]BY(?:[- ](NC|SA|ND))?(?:[- ](SA|ND))?(?:[- ](?:v\.?\s*)?(\d\.\d))?(?![A-Za-z0-9])/g,
    id: m => ccId(m[1], m[2], m[3]),
  },
  {
    re: /\bCreative\s+Commons\s+Attribution(?:[- ]?(Non-?Commercial))?(?:[- ]?(Share-?Alike|No-?Deriv(?:ative)?s?))?(?:[- ]?(Share-?Alike|No-?Deriv(?:ative)?s?))?(?:\s+(?:Licen[sc]e\s+)?(?:(?:version|v\.?)\s*)?(\d\.\d))?/gi,
    id: m => {
      const tag = s => (!s ? undefined : /^non/i.test(s) ? 'NC' : /^share/i.test(s) ? 'SA' : 'ND');
      return ccId(tag(m[1]), tag(m[2]) || tag(m[3]), m[4]);
    },
  },
];

function ccId(a, b, version) {
  const parts = [ 'BY' ].concat([ a, b ].filter(Boolean).map(s => s.toUpperCase()));
  const order = [ 'BY', 'NC', 'SA', 'ND' ];
  parts.sort((x, y) => order.indexOf(x) - order.indexOf(y));
  const base = parts.join('-');
  return version ? `CC-${base}-${version}` : `LicenseRef-CC-${base}-unspecified`;
}

const SPDX_LINE = /SPDX-License-Identifier\s*:\s*([^\r\n*]+?)\s*(?:\*\/|-->|$)/i;

/**
 * The licence evidence in text.
 *
 * @param {string} text
 * @param {'source'|'description'} kind - where the text comes from
 */
const scan = (text, kind) => {
  const found = [];
  if (typeof text !== 'string' || !text) {
    return found;
  }
  const spdxSource = kind === 'source' ? 'spdx' : 'description';
  text.split(/\r?\n/).forEach((line, i) => {
    const m = SPDX_LINE.exec(line);
    if (m && m[1]) {
      found.push({ licence: normaliseSpdx(m[1]), source: spdxSource, line: i + 1, quote: clip(line.trim()), tag: true });
    }
  });
  const tagLines = new Set(found.map(e => e.line));
  const flat = flatten(text);
  MATCHERS.forEach(matcher => {
    const re = new RegExp(matcher.re.source, matcher.re.flags);
    let m;
    while ((m = re.exec(flat.text)) !== null) {
      if (m[0] === '') {
        re.lastIndex++;
        continue;
      }
      const licence = matcher.id(m, { text: flat.text, end: m.index + m[0].length });
      if (licence && !tagLines.has(flat.lineOf[m.index] || 1)) {
        const near = flat.text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
        found.push({
          licence,
          source: kind === 'source' ? 'header' : 'description',
          line: flat.lineOf[m.index] || 1,
          quote: clip(m[0]),
          // in a description, a licence word near the name makes it a statement about the licence
          context: /licen[sc]|copyright|released under|distributed under|terms of/i.test(near),
        });
      }
    }
  });
  // a GPL name that the long form already covered at the same place is one finding
  const seen = new Set();
  return found
    .sort((a, b) => a.line - b.line)
    .filter(e => {
      const key = `${e.licence}:${e.line}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
};

module.exports = { scan, normaliseSpdx, flatten };
