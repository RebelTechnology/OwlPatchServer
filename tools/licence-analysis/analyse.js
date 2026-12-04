#!/usr/bin/env node
'use strict';

/**
 * One-off licence analysis (DEL18): proposes a licence for each patch, with its evidence, for the operator to
 * review. Read-only: it reads patch records, source files and pre-fetched GitHub data, and writes one report
 * file. It has no database or network code. See README.md.
 */

const fs = require('fs');
const path = require('path');

const { scan } = require('./detect');
const { readDump } = require('../../migrate/lib/source');

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;

const HELP = `Usage: node tools/licence-analysis/analyse.js --input <file|dir> [--input ...] [options]

  --input PATH     patch records: a mongodump patches.bson, a mongoexport patches.json (lines or array), an API
                   response ({"result": ...}), or a directory of such .json files (searched recursively). Repeatable.
  --files DIR      patch source files, laid out as the API's UPLOAD_PATH / the live wp-content/uploads/patch-files:
                   DIR/<patchId>/<file name>. Without it only the description (and --github data) is analysed.
  --github FILE    pre-fetched GitHub metadata, JSON: { "owner/repo": { "license": { "spdx_id": "MIT" } } }
                   (GitHub's repos API shape; "license": "MIT" also accepted). Never fetched by this tool.
  --out FILE       report file (.csv or .json, by extension); default: JSON on stdout
  --format FMT     csv or json, overriding the extension
  --help
`;

const parseArgs = argv => {
  const opts = { input: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`${a} needs a value`);
      }
      return argv[++i];
    };
    if (a === '--input') {
      opts.input.push(value());
    } else if (a === '--files') {
      opts.files = value();
    } else if (a === '--github') {
      opts.github = value();
    } else if (a === '--out') {
      opts.out = value();
    } else if (a === '--format') {
      opts.format = value();
    } else if (a === '--help' || a === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument ${a}`);
    }
  }
  return opts;
};

const walkJson = dir => fs.readdirSync(dir, { withFileTypes: true })
  .sort((a, b) => (a.name < b.name ? -1 : 1))
  .reduce((out, e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      return out.concat(walkJson(full));
    }
    return /\.(json|bson)$/i.test(e.name) && !/\.metadata\.json$/i.test(e.name) ? out.concat(full) : out;
  }, []);

const isPatch = d => d && typeof d === 'object' && !Array.isArray(d) && ('_id' in d || 'name' in d) && ('github' in d || 'description' in d);

/** Patch documents from a parsed JSON value of any supported shape. */
const patchesOf = value => {
  if (Array.isArray(value)) {
    return value.filter(isPatch);
  }
  if (value && typeof value === 'object') {
    if (value.result !== undefined) {
      return patchesOf(value.result);
    }
    return isPatch(value) ? [ value ] : [];
  }
  return [];
};

const readRecords = file => {
  if (/\.bson$/i.test(file)) {
    return readDump(file);
  }
  const text = fs.readFileSync(file, 'utf8');
  try {
    return patchesOf(JSON.parse(text));
  } catch (e) {
    return readDump(file).filter(isPatch); // mongoexport lines, Extended JSON
  }
};

const loadPatches = inputs => {
  const byId = new Map();
  inputs.forEach(input => {
    const files = fs.statSync(input).isDirectory() ? walkJson(input) : [ input ];
    files.forEach(file => {
      readRecords(file).forEach(doc => {
        const id = idOf(doc);
        const key = id || `${file}#${byId.size}`;
        if (!byId.has(key)) {
          byId.set(key, doc);
        }
      });
    });
  });
  return Array.from(byId.values());
};

const idOf = doc => {
  const id = doc._id;
  if (id && typeof id === 'object') {
    return String(id.hex || id.$oid || id);
  }
  return id === undefined ? '' : String(id);
};

const safeDecode = s => {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
};

/**
 * Where a source URL of a patch points: { dir, name } for a file the site stores, { repo } for GitHub, or null.
 */
const classify = url => {
  const s = String(url);
  let m = /\/api\/patch\/([^/]+)\/files\/([^/?#]+)/.exec(s) || /\/wp-content\/uploads\/patch-files\/([^/]+)\/([^?#]+)$/.exec(s);
  if (m) {
    return { dir: m[1], name: safeDecode(m[2]) };
  }
  m = /^https?:\/\/(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\/([^/]+)\/([^/#?]+)/i.exec(s);
  return m ? { repo: `${m[1]}/${m[2].replace(/\.git$/, '')}`.toLowerCase() } : null;
};

const sanitise = name => name.replace(/[^A-Za-z0-9._-]/g, '_');

/** The file for a stored-source link under the files directory, or null. Names are never allowed to leave it. */
const findFile = (root, patchId, link) => {
  const ok = n => n && !/[\\/]/.test(n) && n !== '..' && n !== '.';
  if (!ok(link.name)) {
    return null;
  }
  for (const dir of [ link.dir, patchId ]) {
    if (!ok(dir)) {
      continue;
    }
    for (const name of [ link.name, sanitise(link.name) ]) {
      const f = path.join(root, dir, name);
      try {
        if (fs.statSync(f).isFile()) {
          return f;
        }
      } catch (e) {
        // not there
      }
    }
  }
  return null;
};

const githubLicence = (meta, repo) => {
  if (!meta || !repo) {
    return null;
  }
  const entry = meta[repo] || meta[Object.keys(meta).find(k => k.toLowerCase() === repo)];
  if (!entry) {
    return null;
  }
  const lic = entry.license !== undefined ? entry.license : entry;
  const id = typeof lic === 'string' ? lic : lic && (lic.spdx_id || lic.spdxId);
  return id && !/^(NOASSERTION|OTHER|NONE)$/i.test(id) ? { id, repo } : null;
};

const analysePatch = (doc, options) => {
  const patchId = idOf(doc);
  const evidence = [];
  const notes = [];
  scan(doc.description, 'description').forEach(e => {
    evidence.push({ licence: e.licence, source: 'description', file: 'description', line: e.line, quote: e.quote, strong: e.tag || e.context });
  });
  if (doc.instructions) {
    scan(doc.instructions, 'description').forEach(e => {
      evidence.push({ licence: e.licence, source: 'description', file: 'instructions', line: e.line, quote: e.quote, strong: e.tag || e.context });
    });
  }
  const links = Array.isArray(doc.github) ? doc.github : [];
  const repos = new Set();
  links.forEach(url => {
    const link = classify(url);
    if (!link) {
      return;
    }
    if (link.repo) {
      repos.add(link.repo);
      return;
    }
    if (!options.files) {
      return;
    }
    const file = findFile(options.files, patchId, link);
    if (!file) {
      notes.push(`source not found: ${link.name}`);
      return;
    }
    const size = fs.statSync(file).size;
    if (size > MAX_SOURCE_BYTES) {
      notes.push(`source too large, skipped: ${link.name}`);
      return;
    }
    const data = fs.readFileSync(file);
    if (data.includes(0)) {
      notes.push(`binary, skipped: ${link.name}`);
      return;
    }
    scan(data.toString('utf8'), 'source').forEach(e => {
      evidence.push({ licence: e.licence, source: e.source, file: link.name, line: e.line, quote: e.quote, strong: true });
    });
  });
  repos.forEach(repo => {
    const g = githubLicence(options.githubMeta, repo);
    if (g) {
      evidence.push({ licence: g.id, source: 'github', file: g.repo, line: 0, quote: `GitHub licence: ${g.id}`, strong: true });
    }
  });
  const decision = decide(evidence);
  return {
    patchId,
    name: doc.name || '',
    proposedLicence: decision.licence,
    confidence: decision.confidence,
    conflict: decision.conflict,
    candidates: decision.candidates,
    evidence: evidence.map(({ strong, ...rest }) => rest),
    notes,
  };
};

/**
 * The proposal from the evidence. One licence found: it, with high confidence when a source file names it (SPDX tag
 * or licence text), medium for GitHub metadata or a description that speaks of the licence, low for a bare name in
 * the description. Several licences: 'unknown', low, with the conflict flagged and the candidates listed. None:
 * 'unknown', never a default.
 */
const decide = evidence => {
  const candidates = Array.from(new Set(evidence.map(e => e.licence)));
  if (!candidates.length) {
    return { licence: 'unknown', confidence: 'none', conflict: false, candidates };
  }
  if (candidates.length > 1) {
    return { licence: 'unknown', confidence: 'low', conflict: true, candidates };
  }
  const rank = e => (e.source === 'spdx' || e.source === 'header' ? 3 : e.strong ? 2 : 1);
  const best = Math.max(...evidence.map(rank));
  return { licence: candidates[0], confidence: [ '', 'low', 'medium', 'high' ][best], conflict: false, candidates };
};

const csvCell = v => {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const toCsv = results => {
  const rows = [ [ 'patch_id', 'name', 'proposed_licence', 'confidence', 'conflict', 'candidates', 'evidence', 'notes' ] ];
  results.forEach(r => {
    rows.push([
      r.patchId, r.name, r.proposedLicence, r.confidence, r.conflict ? 'yes' : 'no', r.candidates.join('; '),
      r.evidence.map(e => `[${e.source}] ${e.licence} ${e.file}${e.line ? `:${e.line}` : ''}: ${e.quote}`).join(' | '),
      r.notes.join('; '),
    ]);
  });
  return `${rows.map(r => r.map(csvCell).join(',')).join('\n')}\n`;
};

const analyse = (docs, options = {}) => docs.map(d => analysePatch(d, options));

const main = argv => {
  const opts = parseArgs(argv);
  if (opts.help || !opts.input.length) {
    process.stdout.write(HELP);
    return opts.help ? 0 : 2;
  }
  const docs = loadPatches(opts.input);
  const githubMeta = opts.github ? JSON.parse(fs.readFileSync(opts.github, 'utf8')) : undefined;
  const results = analyse(docs, { files: opts.files, githubMeta });
  const format = opts.format || (opts.out && /\.csv$/i.test(opts.out) ? 'csv' : 'json');
  const body = format === 'csv' ? toCsv(results) : `${JSON.stringify(results, null, 2)}\n`;
  if (opts.out) {
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, body);
  } else {
    process.stdout.write(body);
  }
  const count = c => results.filter(r => r.confidence === c).length;
  const summary = `licence-analysis: patches=${results.length} high=${count('high')} medium=${count('medium')} low=${count('low')} none=${count('none')} conflicts=${results.filter(r => r.conflict).length}`;
  (opts.out ? process.stdout : process.stderr).write(`${summary}\n`);
  return 0;
};

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`licence-analysis: ${e.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { analyse, analysePatch, decide, toCsv, classify, loadPatches, githubLicence };
