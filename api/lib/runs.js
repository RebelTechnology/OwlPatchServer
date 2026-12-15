'use strict';

const { compilerLabel } = require('./patch-build');

/** A change in CPU of at least this many percentage points between two compilers is reported. */
const CPU_THRESHOLD = 5;
/** A change in memory of at least this fraction of the earlier value is reported. */
const MEM_THRESHOLD = 0.1;

const invalid = (field, message) => ({ public: true, status: 400, type: 'not_valid', field, message });

const text = (body, field, max, required) => {
  const value = body[field];
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw invalid(field, `The ${field} is required.`);
    }
    return undefined;
  }
  if (typeof value !== 'string') {
    throw invalid(field, `The ${field} must be text.`);
  }
  const trimmed = value.trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(trimmed)) {
    throw invalid(field, `The ${field} must not contain control characters.`);
  }
  if (trimmed.length > max) {
    throw invalid(field, `The ${field} can be at most ${max} characters.`);
  }
  if (!trimmed && required) {
    throw invalid(field, `The ${field} is required.`);
  }
  return trimmed || undefined;
};

const number = (body, field, max) => {
  const value = body[field];
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw invalid(field, `The ${field} must be a number from 0 to ${max}.`);
  }
  return value;
};

/** Validates a POST /runs body into the fields the client may set. */
const parseRun = (body, platforms) => {
  const platform = body.platform === undefined ? 'OWL2' : String(body.platform).toUpperCase();
  if (!platforms.includes(platform)) {
    throw invalid('platform', 'The platform must be OWL2 or OWL3.');
  }
  if (body.result !== 'works' && body.result !== 'fails') {
    throw invalid('result', 'The result must be "works" or "fails".');
  }
  const run = {
    platform,
    device: text(body, 'device', 100, true),
    result: body.result,
  };
  [ [ 'firmware', text(body, 'firmware', 100) ], [ 'note', text(body, 'note', 500) ],
    [ 'cpu', number(body, 'cpu', 100) ], [ 'mem', number(body, 'mem', 4294967296) ] ].forEach(([ field, value ]) => {
    if (value !== undefined) {
      run[field] = value;
    }
  });
  return run;
};

const compilerKey = run => `${run.compilerImage || ''}|${run.compilerCommit || ''}`;

/** The public form of a run. */
const publicRun = run => {
  const out = {
    platform: run.platform,
    device: run.device,
    compiler: compilerLabel(run.compilerImage, run.compilerCommit),
    compilerImage: run.compilerImage,
    compilerCommit: run.compilerCommit,
    buildCompiledAt: run.buildCompiledAt,
    result: run.result,
    at: run.at,
  };
  [ 'firmware', 'cpu', 'mem', 'note' ].forEach(field => {
    if (run[field] !== undefined) {
      out[field] = run[field];
    }
  });
  return out;
};

/**
 * The latest run per device, platform and compiler, newest first.
 *
 * @param {Object[]} runs - stored runs of one patch, oldest first
 */
const latestRuns = runs => {
  const latest = new Map();
  runs.forEach(run => latest.set(`${run.device}|${run.platform}|${compilerKey(run)}`, run));
  return [ ...latest.values() ].sort((a, b) => new Date(b.at) - new Date(a.at)).map(publicRun);
};

const delta = (before, after) => (before === undefined || after === undefined ? null : after - before);

/**
 * Changes of CPU or memory between compiler versions on the same device. For each device and platform, the
 * latest working run per compiler is taken, the compilers are ordered by when their build was made, and each
 * consecutive pair is compared. A pair is reported when the CPU moved by CPU_THRESHOLD points or more, or the
 * memory by MEM_THRESHOLD of the earlier value or more.
 *
 * @param {Object[]} runs - stored runs of one patch
 * @return {Object[]} { device, platform, from, to, cpuDelta, memDelta, rose } oldest pair first; `from` and `to`
 *   are public runs; `rose` is true when the CPU or memory went up
 */
const changes = runs => {
  const groups = new Map();
  runs.filter(r => r.result === 'works').sort((a, b) => new Date(a.at) - new Date(b.at)).forEach(run => {
    const group = `${run.device}|${run.platform}`;
    if (!groups.has(group)) {
      groups.set(group, new Map());
    }
    groups.get(group).set(compilerKey(run), run);
  });
  const found = [];
  groups.forEach(byCompiler => {
    const ordered = [ ...byCompiler.values() ].sort((a, b) => new Date(a.buildCompiledAt) - new Date(b.buildCompiledAt));
    for (let i = 1; i < ordered.length; i++) {
      const from = ordered[i - 1];
      const to = ordered[i];
      const cpuDelta = delta(from.cpu, to.cpu);
      const memDelta = delta(from.mem, to.mem);
      const cpuMoved = cpuDelta !== null && Math.abs(cpuDelta) >= CPU_THRESHOLD;
      const memMoved = memDelta !== null && from.mem > 0 && Math.abs(memDelta) / from.mem >= MEM_THRESHOLD;
      if (cpuMoved || memMoved) {
        found.push({
          device: to.device,
          platform: to.platform,
          from: publicRun(from),
          to: publicRun(to),
          cpuDelta: cpuMoved ? cpuDelta : null,
          memDelta: memMoved ? memDelta : null,
          rose: (cpuMoved && cpuDelta > 0) || (memMoved && memDelta > 0),
        });
      }
    }
  });
  return found;
};

module.exports = { parseRun, publicRun, latestRuns, changes, CPU_THRESHOLD, MEM_THRESHOLD };
